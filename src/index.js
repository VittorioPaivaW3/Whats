require('dotenv').config({ quiet: true });

const fs = require('fs/promises');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const P = require('pino');
const {
  default: makeWASocket,
  DisconnectReason,
  WAMessageStubType,
  downloadContentFromMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState
} = require('@whiskeysockets/baileys');

const PORT = Number(process.env.PORT || 3010);
const SESSION_FOLDER = process.env.SESSION_FOLDER || 'auth_info';
const RECONNECT_DELAY_MS = Number(process.env.RECONNECT_DELAY_MS || 3000);
const MAX_MESSAGES_PER_CHAT = Number(process.env.MAX_MESSAGES_PER_CHAT || 3000);
const MAX_EDITS_PER_MESSAGE = Number(process.env.MAX_EDITS_PER_MESSAGE || 20);
const AUTH_USER = String(process.env.PANEL_AUTH_USER || 'admin');
const AUTH_PASS = String(process.env.PANEL_AUTH_PASS || 'admin123');
const AUTH_COOKIE_NAME = 'zap_auth';
const AUTH_SESSION_TTL_MS = Number(process.env.PANEL_AUTH_TTL_MS || 12 * 60 * 60 * 1000);

const SESSION_DIR_PATH = path.isAbsolute(SESSION_FOLDER)
  ? SESSION_FOLDER
  : path.join(__dirname, '..', SESSION_FOLDER);
const SESSION_INSTANCES_DIR = path.join(SESSION_DIR_PATH, 'instances');

const DATA_DIR = path.join(__dirname, '..', 'data');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const STORES_DIR = path.join(DATA_DIR, 'stores');
const CONNECTIONS_FILE = path.join(DATA_DIR, 'connections.json');
const CHATBOT_FILE = path.join(DATA_DIR, 'chatbot.json');
const LEGACY_STORE_FILE = path.join(DATA_DIR, 'messages.json');

const MAX_CHATBOT_RULES_PER_CONNECTION = Number(process.env.MAX_CHATBOT_RULES_PER_CONNECTION || 200);
const MAX_CHATBOT_FLOWS_PER_CONNECTION = Number(process.env.MAX_CHATBOT_FLOWS_PER_CONNECTION || 120);
const MAX_CHATBOT_ACTIONS_PER_FLOW = Number(process.env.MAX_CHATBOT_ACTIONS_PER_FLOW || 12);

const DEFAULT_CONNECTION_ID = 'principal';

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const connectionRegistry = {
  items: []
};

const runtimes = new Map();
const authSessions = new Map();

function ensureNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseTimestampMs(messageTimestamp) {
  const raw = ensureNumber(messageTimestamp, 0);
  if (!raw) return Date.now();
  return raw > 9999999999 ? raw : raw * 1000;
}

function sanitizeId(value) {
  return String(value || 'msg').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
}

function sanitizeConnectionId(value) {
  const cleaned = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  return cleaned.slice(0, 64);
}

function getRuntimeStoreFile(connectionId) {
  return path.join(STORES_DIR, `${sanitizeConnectionId(connectionId)}.json`);
}

function getRuntimeSessionDir(connectionId) {
  return path.join(SESSION_INSTANCES_DIR, sanitizeConnectionId(connectionId));
}

function getFileExtension(mimetype, mediaKind) {
  const mimeToExt = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'video/mp4': 'mp4'
  };

  if (mimetype) {
    const normalizedMime = String(mimetype).split(';')[0].trim().toLowerCase();
    if (mimeToExt[normalizedMime]) return mimeToExt[normalizedMime];
    if (normalizedMime.includes('/')) {
      return normalizedMime.split('/')[1] || 'bin';
    }
  }

  const fallbackByType = {
    image: 'jpg',
    audio: 'ogg',
    video: 'mp4',
    sticker: 'webp',
    document: 'bin'
  };

  return fallbackByType[mediaKind] || 'bin';
}

function summarizeMessage(message) {
  if (message.type === 'text' && message.text) {
    return String(message.text).slice(0, 80);
  }

  if (message.type === 'image') return '[Foto]';
  if (message.type === 'audio') return '[Audio]';
  if (message.type === 'sticker') return '[Figurinha]';
  if (message.type === 'video') return '[Video]';

  return '[Mensagem]';
}

function getContactTitle(jid, name) {
  if (name) return name;
  return String(jid || '').split('@')[0] || 'Contato';
}

function normalizeJidValue(jid) {
  if (!jid) return '';
  return String(jid).trim().toLowerCase().replace(/:\d+(?=@)/, '');
}

function isPnJid(jid) {
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@hosted');
}

function isLidJid(jid) {
  return jid.endsWith('@lid') || jid.endsWith('@hosted.lid');
}

function createDefaultChatbotConfig() {
  return {
    enabled: false,
    rules: [],
    flows: []
  };
}

function normalizeChatbotMode(value) {
  const mode = String(value || '').trim();
  if (mode === 'exact' || mode === 'startsWith' || mode === 'contains') {
    return mode;
  }
  return 'startsWith';
}

function normalizeChatbotForwardTo(value) {
  const raw = normalizeJidValue(value);
  if (!raw) return '';

  if (raw.includes('@')) {
    return raw;
  }

  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';

  return `${digits}@s.whatsapp.net`;
}

function sanitizeChatbotTriggers(rawTriggers) {
  const list = Array.isArray(rawTriggers)
    ? rawTriggers
    : String(rawTriggers || '')
      .split(/\r?\n|,/)
      .map((item) => item.trim());

  const normalized = [];
  const seen = new Set();
  for (const item of list) {
    const trigger = String(item || '').trim().slice(0, 120);
    if (!trigger) continue;
    const key = trigger.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(trigger);
    if (normalized.length >= 20) break;
  }
  return normalized;
}

function sanitizeChatbotRule(rawRule) {
  const command = String(rawRule?.command || '').trim().slice(0, 80);
  if (!command) return null;

  const forwardTo = normalizeChatbotForwardTo(rawRule?.forwardTo);
  if (!forwardTo) return null;

  return {
    id: sanitizeId(rawRule?.id || `rule_${crypto.randomBytes(6).toString('hex')}`),
    command,
    commandNormalized: command.toLowerCase(),
    matchMode: normalizeChatbotMode(rawRule?.matchMode),
    forwardTo,
    replyText: String(rawRule?.replyText || '').trim().slice(0, 600),
    enabled: rawRule?.enabled !== false,
    createdAt: ensureNumber(rawRule?.createdAt, Date.now())
  };
}

function sanitizeChatbotFlowAction(rawAction) {
  const label = String(rawAction?.label || '').trim().slice(0, 60);
  const parsedNextIds = Array.isArray(rawAction?.nextIds)
    ? rawAction.nextIds
    : [rawAction?.nextId];
  const nextIds = [];
  const nextSeen = new Set();
  for (const candidate of parsedNextIds) {
    const normalizedNext = sanitizeId(candidate || '');
    if (!normalizedNext) continue;
    if (nextSeen.has(normalizedNext)) continue;
    nextSeen.add(normalizedNext);
    nextIds.push(normalizedNext);
    if (nextIds.length >= 20) break;
  }
  const rawX = ensureNumber(rawAction?.ui?.x, 420);
  const rawY = ensureNumber(rawAction?.ui?.y, 120);
  const triggers = sanitizeChatbotTriggers(rawAction?.triggers || rawAction?.trigger || '');
  const sourceType = String(rawAction?.type || '').trim().toLowerCase();
  const fallbackForwardTarget = normalizeChatbotForwardTo(rawAction?.target || rawAction?.forwardTo);
  const text = String(
    rawAction?.text ||
    rawAction?.replyText ||
    (sourceType === 'forward' && fallbackForwardTarget ? `Encaminhamento configurado para ${fallbackForwardTarget}` : '')
  ).trim().slice(0, 1200);
  const ui = {
    x: Math.max(0, Math.min(6000, rawX)),
    y: Math.max(0, Math.min(6000, rawY))
  };

  if (!text) return null;

  return {
    id: sanitizeId(rawAction?.id || `act_${crypto.randomBytes(6).toString('hex')}`),
    type: 'reply',
    label,
    triggers,
    text,
    nextIds,
    nextId: nextIds[0] || '',
    ui
  };
}

function sanitizeChatbotFlow(rawFlow) {
  const parsedActions = Array.isArray(rawFlow?.actions) ? rawFlow.actions : [];
  const actions = [];
  const usedActionIds = new Set();

  for (const action of parsedActions) {
    const sanitizedAction = sanitizeChatbotFlowAction(action);
    if (!sanitizedAction) continue;
    if (usedActionIds.has(sanitizedAction.id)) continue;
    usedActionIds.add(sanitizedAction.id);
    actions.push(sanitizedAction);
  }

  if (!actions.length) return null;
  const limitedActions = actions.slice(0, Math.max(1, MAX_CHATBOT_ACTIONS_PER_FLOW));
  const limitedActionIds = new Set(limitedActions.map((action) => action.id));
  const normalizedActions = limitedActions.map((action) => {
    const parsedNextIds = Array.isArray(action.nextIds)
      ? action.nextIds
      : [action.nextId];
    const nextIds = [];
    const nextSeen = new Set();
    for (const candidate of parsedNextIds) {
      const nextId = sanitizeId(candidate || '');
      if (!nextId) continue;
      if (nextId === action.id) continue;
      if (!limitedActionIds.has(nextId)) continue;
      if (nextSeen.has(nextId)) continue;
      nextSeen.add(nextId);
      nextIds.push(nextId);
    }

    return {
      ...action,
      nextIds,
      nextId: nextIds[0] || ''
    };
  });

  const firstAction = normalizedActions[0] || null;
  const firstActionTriggers = Array.isArray(firstAction?.triggers) ? firstAction.triggers : [];
  const explicitTriggerCommand = String(rawFlow?.triggerCommand || rawFlow?.command || '').trim().slice(0, 80);
  const triggerCommand = (explicitTriggerCommand || String(firstActionTriggers[0] || '').trim()).slice(0, 80);
  if (!triggerCommand) return null;

  const explicitName = String(rawFlow?.name || '').trim().slice(0, 80);
  const derivedName = String(firstAction?.label || '').trim().slice(0, 80);
  const name = explicitName || derivedName || 'Flow por blocos';

  return {
    id: sanitizeId(rawFlow?.id || `flow_${crypto.randomBytes(6).toString('hex')}`),
    name,
    triggerCommand,
    triggerCommandNormalized: triggerCommand.toLowerCase(),
    matchMode: normalizeChatbotMode(rawFlow?.matchMode),
    enabled: rawFlow?.enabled !== false,
    actions: normalizedActions,
    createdAt: ensureNumber(rawFlow?.createdAt, Date.now())
  };
}

function sanitizeChatbotConfig(rawConfig) {
  const parsedRules = Array.isArray(rawConfig?.rules) ? rawConfig.rules : [];
  const rules = [];
  const usedIds = new Set();

  for (const rawRule of parsedRules) {
    const sanitized = sanitizeChatbotRule(rawRule);
    if (!sanitized) continue;
    if (usedIds.has(sanitized.id)) continue;
    usedIds.add(sanitized.id);
    rules.push(sanitized);
  }

  const parsedFlows = Array.isArray(rawConfig?.flows) ? rawConfig.flows : [];
  const flows = [];
  const usedFlowIds = new Set();

  for (const rawFlow of parsedFlows) {
    const sanitizedFlow = sanitizeChatbotFlow(rawFlow);
    if (!sanitizedFlow) continue;
    if (usedFlowIds.has(sanitizedFlow.id)) continue;
    usedFlowIds.add(sanitizedFlow.id);
    flows.push(sanitizedFlow);
  }

  return {
    enabled: Boolean(rawConfig?.enabled),
    rules: rules.slice(0, Math.max(1, MAX_CHATBOT_RULES_PER_CONNECTION)),
    flows: flows.slice(0, Math.max(1, MAX_CHATBOT_FLOWS_PER_CONNECTION))
  };
}

function getPublicChatbotConfig(runtime) {
  const config = sanitizeChatbotConfig(runtime?.chatbot || createDefaultChatbotConfig());
  return {
    enabled: config.enabled,
    rules: config.rules.map((rule) => ({
      id: rule.id,
      command: rule.command,
      matchMode: rule.matchMode,
      forwardTo: rule.forwardTo,
      replyText: rule.replyText || '',
      enabled: rule.enabled !== false,
      createdAt: rule.createdAt
    })),
    flows: config.flows.map((flow) => ({
      id: flow.id,
      name: flow.name,
      triggerCommand: flow.triggerCommand,
      matchMode: flow.matchMode,
      enabled: flow.enabled !== false,
      createdAt: flow.createdAt,
      actions: flow.actions.map((action) => ({
        id: action.id,
        type: 'reply',
        label: action.label || '',
        triggers: Array.isArray(action.triggers) ? action.triggers : [],
        text: action.text || '',
        nextIds: Array.isArray(action.nextIds) ? action.nextIds : (action.nextId ? [action.nextId] : []),
        nextId: action.nextId || '',
        ui: {
          x: ensureNumber(action?.ui?.x, 420),
          y: ensureNumber(action?.ui?.y, 120)
        }
      }))
    }))
  };
}

function textMatchesRule(rule, normalizedText) {
  if (!rule || !normalizedText) return false;

  const command = String(rule.commandNormalized || rule.triggerCommandNormalized || '').trim();
  if (!command) return false;

  if (rule.matchMode === 'exact') {
    return normalizedText === command;
  }

  if (rule.matchMode === 'contains') {
    return normalizedText.includes(command);
  }

  return normalizedText.startsWith(command);
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch (_error) {
    return false;
  }
}

function parseCookieHeader(rawCookieHeader) {
  const raw = String(rawCookieHeader || '').trim();
  if (!raw) return {};

  const cookies = {};
  const pairs = raw.split(';');

  for (const pair of pairs) {
    const separatorIndex = pair.indexOf('=');
    if (separatorIndex < 0) continue;

    const key = pair.slice(0, separatorIndex).trim();
    const value = pair.slice(separatorIndex + 1).trim();
    if (!key) continue;
    cookies[key] = value;
  }

  return cookies;
}

function cleanupAuthSessions() {
  const now = Date.now();
  for (const [token, session] of authSessions.entries()) {
    if (!session || session.expiresAt <= now) {
      authSessions.delete(token);
    }
  }
}

function readAuthSessionFromRequest(req) {
  cleanupAuthSessions();
  const cookies = parseCookieHeader(req?.headers?.cookie || '');
  const token = cookies[AUTH_COOKIE_NAME];
  if (!token) return null;

  const session = authSessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    authSessions.delete(token);
    return null;
  }

  return { token, ...session };
}

function setAuthCookie(res, token) {
  const maxAgeSec = Math.max(60, Math.floor(AUTH_SESSION_TTL_MS / 1000));
  const cookieValue = `${AUTH_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`;
  res.setHeader('Set-Cookie', cookieValue);
}

function clearAuthCookie(res) {
  const cookieValue = `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  res.setHeader('Set-Cookie', cookieValue);
}

function createAuthSession(username) {
  const token = crypto.randomBytes(32).toString('hex');
  const session = {
    username,
    createdAt: Date.now(),
    expiresAt: Date.now() + AUTH_SESSION_TTL_MS
  };
  authSessions.set(token, session);
  return token;
}

function isRequestAuthenticated(req) {
  const session = readAuthSessionFromRequest(req);
  return Boolean(session);
}

function createRuntime(connectionMeta) {
  return {
    meta: connectionMeta,
    sessionDir: getRuntimeSessionDir(connectionMeta.id),
    storeFile: getRuntimeStoreFile(connectionMeta.id),
    sock: null,
    reconnectTimeout: null,
    isStarting: false,
    storeWriteTimeout: null,
    backupStore: {
      chats: {}
    },
    chatbot: createDefaultChatbotConfig(),
    chatbotState: {
      pendingNextByChat: new Map()
    },
    connectionState: {
      connection: 'idle',
      statusText: 'Aguardando inicializacao...',
      qrText: null,
      qrToken: null,
      lastDisconnectCode: null,
      lastError: null,
      userId: null
    }
  };
}

function getPublicState(runtime) {
  return {
    connection: runtime.connectionState.connection,
    statusText: runtime.connectionState.statusText,
    hasQr: Boolean(runtime.connectionState.qrText),
    qrToken: runtime.connectionState.qrToken,
    lastDisconnectCode: runtime.connectionState.lastDisconnectCode,
    lastError: runtime.connectionState.lastError,
    userId: runtime.connectionState.userId
  };
}

function buildChatList(runtime) {
  return Object.values(runtime.backupStore.chats)
    .filter((chat) => Array.isArray(chat.messages) && chat.messages.length > 0)
    .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
    .map((chat) => ({
      jid: chat.jid,
      name: chat.name || '',
      title: getContactTitle(chat.jid, chat.name),
      lastMessageAt: chat.lastMessageAt,
      lastMessagePreview: chat.lastMessagePreview || '',
      totalMessages: chat.messages.length
    }));
}

function buildConnectionSummary(runtime) {
  return {
    id: runtime.meta.id,
    name: runtime.meta.name,
    phone: runtime.meta.phone || '',
    createdAt: runtime.meta.createdAt || Date.now(),
    totalChats: buildChatList(runtime).length,
    state: getPublicState(runtime)
  };
}

function buildConnectionsList() {
  return connectionRegistry.items
    .map((meta) => runtimes.get(meta.id))
    .filter(Boolean)
    .map((runtime) => buildConnectionSummary(runtime));
}

function emitConnectionsList() {
  io.emit('connections:list', buildConnectionsList());
}

function emitConnectionState(runtime) {
  io.emit('connection:state', {
    connectionId: runtime.meta.id,
    state: getPublicState(runtime)
  });
}

function emitChatList(runtime) {
  io.emit('backup:chat-list', {
    connectionId: runtime.meta.id,
    chats: buildChatList(runtime)
  });
}

function updateState(runtime, patch) {
  Object.assign(runtime.connectionState, patch);
  emitConnectionState(runtime);
  emitConnectionsList();
}

function getOrCreateChat(runtime, jid, pushName) {
  if (!runtime.backupStore.chats[jid]) {
    runtime.backupStore.chats[jid] = {
      jid,
      name: pushName || '',
      messages: [],
      lastMessageAt: 0,
      lastMessagePreview: ''
    };
  }

  const chat = runtime.backupStore.chats[jid];
  if (pushName && !chat.name) {
    chat.name = pushName;
  }

  return chat;
}

function mergeChatIntoTarget(targetChat, sourceChat) {
  if (!targetChat || !sourceChat || targetChat.jid === sourceChat.jid) return;

  const byId = new Map();

  for (const message of targetChat.messages || []) {
    byId.set(message.id, message);
  }

  for (const message of sourceChat.messages || []) {
    if (!byId.has(message.id)) {
      targetChat.messages.push(message);
      byId.set(message.id, message);
    }
  }

  targetChat.messages.sort((a, b) => a.timestamp - b.timestamp);

  if ((!targetChat.name || targetChat.name === 'Contato') && sourceChat.name) {
    targetChat.name = sourceChat.name;
  }

  const lastMessage = targetChat.messages[targetChat.messages.length - 1] || null;
  if (lastMessage) {
    targetChat.lastMessageAt = ensureNumber(lastMessage.timestamp, Date.now());
    targetChat.lastMessagePreview = summarizeMessage(lastMessage);
  } else {
    targetChat.lastMessageAt = ensureNumber(sourceChat.lastMessageAt, 0);
    targetChat.lastMessagePreview = sourceChat.lastMessagePreview || '';
  }
}

function scheduleStoreSave(runtime) {
  if (runtime.storeWriteTimeout) return;

  runtime.storeWriteTimeout = setTimeout(async () => {
    runtime.storeWriteTimeout = null;

    try {
      const payload = JSON.stringify(runtime.backupStore, null, 2);
      const tempFile = `${runtime.storeFile}.tmp`;
      await fs.writeFile(tempFile, payload, 'utf8');
      await fs.rename(tempFile, runtime.storeFile);
    } catch (error) {
      console.error(`[${runtime.meta.id}] Falha ao salvar backup local:`, error);
    }
  }, 500);
}

async function ensureRuntimeStorage(runtime) {
  await fs.mkdir(MEDIA_DIR, { recursive: true });
  await fs.mkdir(STORES_DIR, { recursive: true });
  await fs.mkdir(SESSION_INSTANCES_DIR, { recursive: true });

  try {
    const raw = await fs.readFile(runtime.storeFile, 'utf8');
    const parsed = JSON.parse(raw);

    if (parsed && typeof parsed === 'object' && parsed.chats && typeof parsed.chats === 'object') {
      runtime.backupStore.chats = parsed.chats;

      for (const chat of Object.values(runtime.backupStore.chats)) {
        if (!Array.isArray(chat.messages)) chat.messages = [];
        if (typeof chat.name !== 'string') chat.name = '';
        if (typeof chat.lastMessagePreview !== 'string') chat.lastMessagePreview = '';
        chat.lastMessageAt = ensureNumber(chat.lastMessageAt, 0);

        for (const storedMessage of chat.messages) {
          if (!storedMessage.direction) {
            storedMessage.direction = 'incoming';
          }
        }
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error(`[${runtime.meta.id}] Falha ao carregar mensagens salvas:`, error);
    }
  }
}

function unwrapMessageContent(content) {
  let current = content;

  while (current) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
      continue;
    }

    if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
      continue;
    }

    if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
      continue;
    }

    if (current.viewOnceMessageV2Extension?.message) {
      current = current.viewOnceMessageV2Extension.message;
      continue;
    }

    break;
  }

  return current || {};
}

function parseMessageContent(rawContent) {
  if (!rawContent) return null;

  const content = unwrapMessageContent(rawContent);

  if (content.conversation) {
    return {
      type: 'text',
      text: content.conversation.trim(),
      mediaKind: null,
      mediaPayload: null,
      mimetype: null
    };
  }

  if (content.extendedTextMessage?.text) {
    return {
      type: 'text',
      text: content.extendedTextMessage.text.trim(),
      mediaKind: null,
      mediaPayload: null,
      mimetype: null
    };
  }

  if (content.imageMessage) {
    return {
      type: 'image',
      text: String(content.imageMessage.caption || '').trim(),
      mediaKind: 'image',
      mediaPayload: content.imageMessage,
      mimetype: content.imageMessage.mimetype || 'image/jpeg'
    };
  }

  if (content.audioMessage) {
    return {
      type: 'audio',
      text: '',
      mediaKind: 'audio',
      mediaPayload: content.audioMessage,
      mimetype: content.audioMessage.mimetype || 'audio/ogg'
    };
  }

  if (content.stickerMessage) {
    return {
      type: 'sticker',
      text: '',
      mediaKind: 'sticker',
      mediaPayload: content.stickerMessage,
      mimetype: content.stickerMessage.mimetype || 'image/webp'
    };
  }

  if (content.videoMessage) {
    return {
      type: 'video',
      text: String(content.videoMessage.caption || '').trim(),
      mediaKind: 'video',
      mediaPayload: content.videoMessage,
      mimetype: content.videoMessage.mimetype || 'video/mp4'
    };
  }

  return null;
}

function parseIncomingMessage(message) {
  if (!message?.message) return null;

  const parsedContent = parseMessageContent(message.message);
  if (!parsedContent) return null;

  return {
    id: message.key?.id || `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: parseTimestampMs(message.messageTimestamp),
    ...parsedContent
  };
}

async function resolvePnJidFromLid(runtime, lidJid) {
  if (!isLidJid(lidJid)) return '';

  const lidMapping = runtime.sock?.signalRepository?.lidMapping;
  if (!lidMapping || typeof lidMapping.getPNForLID !== 'function') return '';

  try {
    let mappedPn = await lidMapping.getPNForLID(lidJid);

    if (!mappedPn && lidJid.endsWith('@hosted.lid')) {
      mappedPn = await lidMapping.getPNForLID(lidJid.replace(/@hosted\.lid$/, '@lid'));
    }

    return normalizeJidValue(mappedPn);
  } catch (_error) {
    return '';
  }
}

async function resolveChatRefFromKey(runtime, key) {
  const remoteJid = normalizeJidValue(key?.remoteJid);
  const remoteJidAlt = normalizeJidValue(key?.remoteJidAlt);
  const participant = normalizeJidValue(key?.participant);
  const participantAlt = normalizeJidValue(key?.participantAlt);

  const candidateSet = new Set([remoteJidAlt, remoteJid, participantAlt, participant].filter(Boolean));
  for (const jid of Array.from(candidateSet)) {
    if (!isLidJid(jid)) continue;

    const mappedPn = await resolvePnJidFromLid(runtime, jid);
    if (mappedPn) {
      candidateSet.add(mappedPn);
    }
  }

  const candidates = Array.from(candidateSet);
  if (!candidates.length) {
    return { chatJid: '', aliases: [] };
  }

  const preferred =
    candidates.find((jid) => isPnJid(jid)) ||
    candidates.find((jid) => !jid.endsWith('@lid') && !jid.endsWith('@hosted.lid')) ||
    candidates[0];

  const aliases = [...new Set(candidates.filter((jid) => jid !== preferred))];
  return { chatJid: preferred, aliases };
}

async function consolidateStoredChatsWithLidMappings(runtime) {
  const lidJids = Object.keys(runtime.backupStore.chats).filter((jid) => isLidJid(normalizeJidValue(jid)));
  if (!lidJids.length) return false;

  let changed = false;

  for (const lidJid of lidJids) {
    const sourceChat = runtime.backupStore.chats[lidJid];
    if (!sourceChat) continue;

    const mappedPn = await resolvePnJidFromLid(runtime, normalizeJidValue(lidJid));
    if (!mappedPn || mappedPn === normalizeJidValue(lidJid)) continue;

    const targetChat = getOrCreateChat(runtime, mappedPn, sourceChat.name || '');
    mergeChatIntoTarget(targetChat, sourceChat);

    if (lidJid !== targetChat.jid) {
      delete runtime.backupStore.chats[lidJid];
      changed = true;
    }
  }

  return changed;
}

async function saveMediaFromMessage(runtime, parsedMessage) {
  if (!parsedMessage?.mediaPayload || !parsedMessage.mediaKind) return null;

  const mediaStream = await downloadContentFromMessage(parsedMessage.mediaPayload, parsedMessage.mediaKind);
  const chunks = [];

  for await (const chunk of mediaStream) {
    chunks.push(Buffer.from(chunk));
  }

  const buffer = Buffer.concat(chunks);
  if (!buffer.length) return null;

  const extension = getFileExtension(parsedMessage.mimetype, parsedMessage.mediaKind);
  const fileName = `${runtime.meta.id}_${Date.now()}_${sanitizeId(parsedMessage.id)}.${extension}`;
  const absolutePath = path.join(MEDIA_DIR, fileName);

  await fs.writeFile(absolutePath, buffer);

  return {
    url: `/media/${encodeURIComponent(fileName)}`,
    fileName,
    mimetype: parsedMessage.mimetype,
    size: buffer.length
  };
}

function notifyBackupUpdate(runtime, payload) {
  io.emit('backup:new-message', {
    connectionId: runtime.meta.id,
    ...payload
  });
}

function resolveFlowActionExecutionOrder(flow) {
  const actions = Array.isArray(flow?.actions) ? flow.actions : [];
  if (!actions.length) return [];
  return actions;
}

function setPendingNextForChat(runtime, chatJid, flowId, actionIds) {
  if (!runtime?.chatbotState?.pendingNextByChat || !chatJid) return;
  const normalizedActionIds = Array.isArray(actionIds)
    ? actionIds
      .map((item) => sanitizeId(item || ''))
      .filter(Boolean)
    : [];
  if (!flowId || !normalizedActionIds.length) {
    runtime.chatbotState.pendingNextByChat.delete(chatJid);
    return;
  }
  runtime.chatbotState.pendingNextByChat.set(chatJid, { flowId, actionIds: normalizedActionIds });
}

function getPendingNextForChat(runtime, chatJid) {
  if (!runtime?.chatbotState?.pendingNextByChat || !chatJid) return null;
  return runtime.chatbotState.pendingNextByChat.get(chatJid) || null;
}

function clearPendingNextForChat(runtime, chatJid) {
  if (!runtime?.chatbotState?.pendingNextByChat || !chatJid) return;
  runtime.chatbotState.pendingNextByChat.delete(chatJid);
}

function getActionTriggerSet(action) {
  const list = Array.isArray(action?.triggers) ? action.triggers : [];
  const normalized = [];
  const seen = new Set();

  for (const item of list) {
    const trigger = String(item || '').trim().toLowerCase();
    if (!trigger) continue;
    if (seen.has(trigger)) continue;
    seen.add(trigger);
    normalized.push(trigger);
  }

  return normalized;
}

function actionMatchesIncomingText(action, normalizedText) {
  if (!normalizedText) return false;
  const triggers = getActionTriggerSet(action);
  if (!triggers.length) return false;
  return triggers.includes(normalizedText);
}

function resolveEnabledFlows(runtime) {
  const flows = Array.isArray(runtime?.chatbot?.flows) ? runtime.chatbot.flows : [];
  return flows
    .filter((flow) => flow.enabled !== false)
    .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

async function executeMatchedBlock(runtime, chat, flow, action, normalizedText) {
  const orderedActions = resolveFlowActionExecutionOrder(flow);
  const actionMap = new Map(orderedActions.map((item) => [item.id, item]));
  const responseText = String(action?.text || '').trim();
  if (!responseText) return false;

  await runtime.sock.sendMessage(chat.jid, {
    text: responseText
  });

  const parsedNextIds = Array.isArray(action?.nextIds)
    ? action.nextIds
    : [action?.nextId];
  const nextIds = parsedNextIds
    .map((item) => sanitizeId(item || ''))
    .filter((item, index, list) => item && item !== action.id && list.indexOf(item) === index && actionMap.has(item));

  if (nextIds.length) {
    setPendingNextForChat(runtime, chat.jid, flow.id, nextIds);
  } else {
    clearPendingNextForChat(runtime, chat.jid);
  }

  io.emit('chatbot:triggered', {
    connectionId: runtime.meta.id,
    jid: chat.jid,
    flowId: flow.id,
    flowName: flow.name,
    actionId: action.id,
    command: normalizedText,
    triggeredAt: Date.now()
  });

  return true;
}

async function applyPendingNextIfNeeded(runtime, chat, normalizedText) {
  const pending = getPendingNextForChat(runtime, chat.jid);
  if (!pending?.flowId) return false;

  const flow = resolveEnabledFlows(runtime).find((item) => item.id === pending.flowId) || null;
  if (!flow) {
    clearPendingNextForChat(runtime, chat.jid);
    return false;
  }

  const orderedActions = resolveFlowActionExecutionOrder(flow);
  const actionMap = new Map(orderedActions.map((item) => [item.id, item]));
  const candidateIds = Array.isArray(pending.actionIds)
    ? pending.actionIds
    : (pending.actionId ? [pending.actionId] : []);
  const candidates = candidateIds
    .map((item) => actionMap.get(sanitizeId(item || '')) || null)
    .filter(Boolean);

  if (!candidates.length) {
    clearPendingNextForChat(runtime, chat.jid);
    return false;
  }

  const matchedCandidate = candidates.find((action) => actionMatchesIncomingText(action, normalizedText)) || null;
  if (!matchedCandidate) {
    return false;
  }

  try {
    return await executeMatchedBlock(runtime, chat, flow, matchedCandidate, normalizedText);
  } catch (error) {
    console.error(`[${runtime.meta.id}] Falha ao executar bloco pendente:`, error);
    return false;
  }
}

async function applyChatbotFlowsIfNeeded(runtime, chat, normalizedText) {
  const flows = resolveEnabledFlows(runtime);
  if (!flows.length) return false;

  for (const flow of flows) {
    const orderedActions = resolveFlowActionExecutionOrder(flow);
    const matchedAction = orderedActions.find((action) => actionMatchesIncomingText(action, normalizedText)) || null;
    if (!matchedAction) continue;

    try {
      return await executeMatchedBlock(runtime, chat, flow, matchedAction, normalizedText);
    } catch (error) {
      console.error(`[${runtime.meta.id}] Falha ao executar flow do chatbot:`, error);
      return false;
    }
  }

  return false;
}

async function applyChatbotRulesIfNeeded(runtime, chat, storedMessage) {
  if (!runtime?.sock) return;
  if (!runtime?.chatbot?.enabled) return;
  if (!chat?.jid) return;
  if (!storedMessage || storedMessage.direction !== 'incoming') return;
  if (storedMessage.type !== 'text') return;

  const normalizedText = String(storedMessage.text || '').trim().toLowerCase();
  if (!normalizedText) return;

  const pendingHandled = await applyPendingNextIfNeeded(runtime, chat, normalizedText);
  if (pendingHandled) return;

  await applyChatbotFlowsIfNeeded(runtime, chat, normalizedText);
}

async function storeIncomingMessage(runtime, message) {
  const { chatJid, aliases } = await resolveChatRefFromKey(runtime, message?.key);
  const direction = message?.key?.fromMe ? 'outgoing' : 'incoming';

  if (!chatJid) return;
  if (chatJid === 'status@broadcast') return;
  if (chatJid.endsWith('@g.us')) return;

  const parsedMessage = parseIncomingMessage(message);
  if (!parsedMessage) return;

  const chat = getOrCreateChat(runtime, chatJid, direction === 'incoming' ? message.pushName || '' : '');

  for (const aliasJid of aliases) {
    const aliasChat = runtime.backupStore.chats[aliasJid];
    if (!aliasChat || aliasJid === chat.jid) continue;
    mergeChatIntoTarget(chat, aliasChat);
    delete runtime.backupStore.chats[aliasJid];
  }

  if (chat.messages.some((item) => item.id === parsedMessage.id)) {
    return;
  }

  let media = null;

  if (parsedMessage.mediaPayload) {
    try {
      media = await saveMediaFromMessage(runtime, parsedMessage);
    } catch (error) {
      console.error(`[${runtime.meta.id}] Falha ao baixar midia:`, error);
    }
  }

  const storedMessage = {
    id: parsedMessage.id,
    timestamp: parsedMessage.timestamp,
    direction,
    type: parsedMessage.type,
    text: parsedMessage.text || '',
    media
  };

  chat.messages.push(storedMessage);
  chat.messages.sort((a, b) => a.timestamp - b.timestamp);

  if (chat.messages.length > MAX_MESSAGES_PER_CHAT) {
    chat.messages = chat.messages.slice(chat.messages.length - MAX_MESSAGES_PER_CHAT);
  }

  chat.lastMessageAt = storedMessage.timestamp;
  chat.lastMessagePreview = summarizeMessage(storedMessage);

  scheduleStoreSave(runtime);
  await applyChatbotRulesIfNeeded(runtime, chat, storedMessage);

  notifyBackupUpdate(runtime, {
    jid: chat.jid,
    chat: {
      jid: chat.jid,
      name: chat.name || '',
      title: getContactTitle(chat.jid, chat.name),
      lastMessageAt: chat.lastMessageAt,
      lastMessagePreview: chat.lastMessagePreview,
      totalMessages: chat.messages.length
    },
    message: storedMessage
  });
}

async function resolveStoredChatFromEventKey(runtime, key, messageId) {
  const { chatJid, aliases } = await resolveChatRefFromKey(runtime, key);

  if (!chatJid) {
    return { chatJid, aliases, chat: null };
  }

  if (chatJid === 'status@broadcast' || chatJid.endsWith('@g.us')) {
    return { chatJid, aliases, chat: null };
  }

  const candidateJids = [...new Set([chatJid, ...aliases].filter(Boolean))];

  let chat = null;

  for (const jid of candidateJids) {
    const candidate = runtime.backupStore.chats[jid];
    if (candidate) {
      chat = candidate;
      break;
    }
  }

  if (!chat && messageId) {
    for (const storedChat of Object.values(runtime.backupStore.chats)) {
      if (storedChat?.messages?.some((item) => item.id === messageId)) {
        chat = storedChat;
        break;
      }
    }
  }

  if (!chat) {
    return { chatJid, aliases, chat: null };
  }

  if (chat.jid !== chatJid) {
    const canonicalChat = getOrCreateChat(runtime, chatJid, chat.name || '');
    mergeChatIntoTarget(canonicalChat, chat);

    if (runtime.backupStore.chats[chat.jid] && chat.jid !== canonicalChat.jid) {
      delete runtime.backupStore.chats[chat.jid];
    }

    chat = canonicalChat;
  }

  for (const aliasJid of aliases) {
    const aliasChat = runtime.backupStore.chats[aliasJid];
    if (!aliasChat || aliasJid === chat.jid) continue;
    mergeChatIntoTarget(chat, aliasChat);
    delete runtime.backupStore.chats[aliasJid];
  }

  return { chatJid, aliases, chat };
}

async function applyEditedMessage(runtime, updateItem) {
  const key = updateItem?.key;
  const messageId = key?.id;
  const { chat } = await resolveStoredChatFromEventKey(runtime, key, messageId);

  if (!messageId) return;
  if (!chat || !Array.isArray(chat.messages) || !chat.messages.length) return;

  const currentMessage = chat.messages.find((item) => item.id === messageId);
  if (!currentMessage) return;
  if (currentMessage.isDeleted) return;

  const editedRawContent =
    updateItem?.update?.message?.editedMessage?.message ||
    updateItem?.update?.message?.editedMessage ||
    null;

  const parsedEdit = parseMessageContent(editedRawContent);
  if (!parsedEdit) return;

  const editedAt = parseTimestampMs(updateItem?.update?.messageTimestamp);
  const originalSnapshot = {
    type: currentMessage.type,
    text: currentMessage.text || '',
    media: currentMessage.media || null,
    timestamp: currentMessage.timestamp
  };

  let resolvedType = parsedEdit.type;
  let resolvedMedia = null;

  if (resolvedType === 'text' && originalSnapshot.media && originalSnapshot.type !== 'text') {
    resolvedType = originalSnapshot.type;
    resolvedMedia = originalSnapshot.media;
  }

  if (parsedEdit.mediaPayload) {
    try {
      resolvedMedia = await saveMediaFromMessage(runtime, {
        ...parsedEdit,
        id: messageId
      });
    } catch (error) {
      console.error(`[${runtime.meta.id}] Falha ao baixar midia da mensagem editada:`, error);
      resolvedMedia = originalSnapshot.media;
    }
  } else if (resolvedType !== 'text') {
    resolvedMedia = originalSnapshot.media;
  }

  const hasMeaningfulChange =
    originalSnapshot.type !== resolvedType ||
    originalSnapshot.text !== parsedEdit.text ||
    (originalSnapshot.media?.url || null) !== (resolvedMedia?.url || null);

  if (!Array.isArray(currentMessage.edits)) {
    currentMessage.edits = [];
  }

  if (hasMeaningfulChange) {
    currentMessage.edits.push({
      editedAt,
      previousType: originalSnapshot.type,
      previousText: originalSnapshot.text,
      previousMedia: originalSnapshot.media || null,
      previousSummary: summarizeMessage({
        type: originalSnapshot.type,
        text: originalSnapshot.text || ''
      })
    });

    if (currentMessage.edits.length > MAX_EDITS_PER_MESSAGE) {
      currentMessage.edits = currentMessage.edits.slice(currentMessage.edits.length - MAX_EDITS_PER_MESSAGE);
    }
  }

  currentMessage.type = resolvedType;
  currentMessage.text = parsedEdit.text || '';
  currentMessage.media = resolvedType === 'text' ? null : resolvedMedia;
  currentMessage.isEdited = true;
  currentMessage.editedAt = editedAt;

  const lastMessage = chat.messages[chat.messages.length - 1];
  if (lastMessage?.id === currentMessage.id) {
    chat.lastMessagePreview = summarizeMessage(currentMessage);
  }

  scheduleStoreSave(runtime);
  io.emit('backup:message-edited', {
    connectionId: runtime.meta.id,
    jid: chat.jid,
    messageId: currentMessage.id,
    editedAt: currentMessage.editedAt
  });
}

function isRevokeUpdate(updateItem) {
  const stubType = updateItem?.update?.messageStubType;
  const protocolType = updateItem?.update?.message?.protocolMessage?.type;

  return stubType === WAMessageStubType.REVOKE || protocolType === 0;
}

async function applyDeletedMessage(runtime, updateItem) {
  const key = updateItem?.key;
  const messageId = key?.id;
  const { chat } = await resolveStoredChatFromEventKey(runtime, key, messageId);

  if (!messageId) return;
  if (!chat || !Array.isArray(chat.messages) || !chat.messages.length) return;

  const currentMessage = chat.messages.find((item) => item.id === messageId);
  if (!currentMessage || currentMessage.isDeleted) return;

  const deletedAt = parseTimestampMs(updateItem?.update?.messageTimestamp);

  currentMessage.deletedSnapshot = {
    type: currentMessage.type,
    text: currentMessage.text || '',
    media: currentMessage.media || null,
    summary: summarizeMessage({
      type: currentMessage.type,
      text: currentMessage.text || ''
    })
  };

  currentMessage.isDeleted = true;
  currentMessage.deletedAt = deletedAt;
  currentMessage.type = 'text';
  currentMessage.text = '[Mensagem apagada pelo usuario]';
  currentMessage.media = null;

  const lastMessage = chat.messages[chat.messages.length - 1];
  if (lastMessage?.id === currentMessage.id) {
    chat.lastMessagePreview = currentMessage.text;
  }

  scheduleStoreSave(runtime);
  io.emit('backup:message-deleted', {
    connectionId: runtime.meta.id,
    jid: chat.jid,
    messageId: currentMessage.id,
    deletedAt: currentMessage.deletedAt
  });
}

async function clearSessionFolderWithRetry(runtime) {
  const attempts = 3;

  for (let index = 0; index < attempts; index += 1) {
    try {
      await fs.rm(runtime.sessionDir, { recursive: true, force: true });
      await fs.mkdir(runtime.sessionDir, { recursive: true });
      return;
    } catch (error) {
      if (index === attempts - 1) {
        throw error;
      }

      await sleep(350);
    }
  }
}

async function waitForQrTokenChange(runtime, previousToken, timeoutMs = 15000) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (runtime.connectionState.qrToken && runtime.connectionState.qrToken !== previousToken) {
      return runtime.connectionState.qrToken;
    }

    if (runtime.connectionState.connection === 'open') {
      return null;
    }

    await sleep(220);
  }

  return null;
}

function scheduleReconnect(runtime) {
  if (runtime.reconnectTimeout) return;

  updateState(runtime, {
    connection: 'reconnecting',
    statusText: `Reconectando em ${Math.round(RECONNECT_DELAY_MS / 1000)}s...`
  });

  runtime.reconnectTimeout = setTimeout(() => {
    runtime.reconnectTimeout = null;
    startWhatsApp(runtime.meta.id).catch((error) => {
      console.error(`[${runtime.meta.id}] Falha na reconexao:`, error);
    });
  }, RECONNECT_DELAY_MS);
}

async function startWhatsApp(connectionId) {
  const runtime = runtimes.get(connectionId);
  if (!runtime) {
    throw new Error('Conexao nao encontrada.');
  }

  if (runtime.isStarting) return;
  runtime.isStarting = true;

  if (runtime.reconnectTimeout) {
    clearTimeout(runtime.reconnectTimeout);
    runtime.reconnectTimeout = null;
  }

  try {
    updateState(runtime, {
      connection: 'connecting',
      statusText: 'Conectando ao WhatsApp...',
      lastError: null
    });

    await fs.mkdir(runtime.sessionDir, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(runtime.sessionDir);
    const { version } = await fetchLatestBaileysVersion();

    const logger = P({
      level: process.env.DEBUG === 'true' ? 'debug' : 'warn'
    });

    const nextSock = makeWASocket({
      auth: state,
      version,
      printQRInTerminal: false,
      logger
    });

    runtime.sock = nextSock;
    nextSock.ev.on('creds.update', saveCreds);

    nextSock.ev.on('connection.update', async (update) => {
      if (runtime.sock !== nextSock) return;

      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        updateState(runtime, {
          connection: 'qr',
          statusText: 'Escaneie o QR Code no WhatsApp.',
          qrText: qr,
          qrToken: Date.now()
        });
      }

      if (connection === 'open') {
        updateState(runtime, {
          connection: 'open',
          statusText: 'WhatsApp conectado com sucesso.',
          qrText: null,
          qrToken: null,
          userId: nextSock.user?.id || null,
          lastDisconnectCode: null,
          lastError: null
        });

        try {
          const mergedChats = await consolidateStoredChatsWithLidMappings(runtime);
          if (mergedChats) {
            scheduleStoreSave(runtime);
            emitChatList(runtime);
          }
        } catch (error) {
          console.error(`[${runtime.meta.id}] Falha ao consolidar chats com mapeamento LID:`, error);
        }
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode || null;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

        updateState(runtime, {
          connection: 'closed',
          statusText: shouldReconnect
            ? `Conexao encerrada (codigo: ${statusCode ?? 'desconhecido'}).`
            : 'Sessao desconectada. Faca um novo login.',
          qrText: null,
          qrToken: null,
          lastDisconnectCode: statusCode,
          userId: null
        });

        if (shouldReconnect) {
          scheduleReconnect(runtime);
        }
      }
    });

    nextSock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (runtime.sock !== nextSock) return;
      if (!Array.isArray(messages) || !messages.length) return;
      if (type !== 'notify' && type !== 'append') return;

      for (const message of messages) {
        try {
          await storeIncomingMessage(runtime, message);
        } catch (error) {
          console.error(`[${runtime.meta.id}] Falha ao processar mensagem recebida:`, error);
        }
      }

      emitChatList(runtime);
    });

    nextSock.ev.on('messages.update', async (updates) => {
      if (runtime.sock !== nextSock) return;
      if (!Array.isArray(updates) || !updates.length) return;

      for (const updateItem of updates) {
        try {
          if (isRevokeUpdate(updateItem)) {
            await applyDeletedMessage(runtime, updateItem);
            continue;
          }

          await applyEditedMessage(runtime, updateItem);
        } catch (error) {
          console.error(`[${runtime.meta.id}] Falha ao processar atualizacao de mensagem:`, error);
        }
      }
    });
  } catch (error) {
    updateState(runtime, {
      connection: 'error',
      statusText: 'Erro ao iniciar conexao com WhatsApp.',
      qrText: null,
      qrToken: null,
      lastError: error?.message || String(error)
    });
    scheduleReconnect(runtime);
  } finally {
    runtime.isStarting = false;
  }
}

async function forceNewLoginFlow(runtime) {
  if (runtime.reconnectTimeout) {
    clearTimeout(runtime.reconnectTimeout);
    runtime.reconnectTimeout = null;
  }

  const activeSock = runtime.sock;
  runtime.sock = null;

  if (activeSock) {
    try {
      await activeSock.logout();
    } catch (_error) {
      // Ignora erro de logout porque logo em seguida forcamos limpeza da sessao local.
    }
  }

  await clearSessionFolderWithRetry(runtime);

  updateState(runtime, {
    connection: 'connecting',
    statusText: 'Sessao limpa. Gerando novo QR...',
    qrText: null,
    qrToken: null,
    lastDisconnectCode: null,
    lastError: null,
    userId: null
  });

  await startWhatsApp(runtime.meta.id);
}

async function saveConnectionRegistry() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const payload = JSON.stringify({ items: connectionRegistry.items }, null, 2);
  const tmpPath = `${CONNECTIONS_FILE}.tmp`;
  await fs.writeFile(tmpPath, payload, 'utf8');
  await fs.rename(tmpPath, CONNECTIONS_FILE);
}

async function saveChatbotRegistry() {
  await fs.mkdir(DATA_DIR, { recursive: true });

  const byConnection = {};
  for (const runtime of runtimes.values()) {
    byConnection[runtime.meta.id] = sanitizeChatbotConfig(runtime.chatbot);
  }

  const payload = JSON.stringify({ byConnection }, null, 2);
  const tmpPath = `${CHATBOT_FILE}.tmp`;
  await fs.writeFile(tmpPath, payload, 'utf8');
  await fs.rename(tmpPath, CHATBOT_FILE);
}

async function loadChatbotRegistry() {
  let byConnection = {};

  try {
    const raw = await fs.readFile(CHATBOT_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && parsed.byConnection && typeof parsed.byConnection === 'object') {
      byConnection = parsed.byConnection;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Falha ao carregar configuracoes do chatbot:', error);
    }
  }

  for (const runtime of runtimes.values()) {
    runtime.chatbot = sanitizeChatbotConfig(byConnection[runtime.meta.id]);
  }

  await saveChatbotRegistry();
}

function ensureUniqueConnectionId(baseId) {
  const seed = sanitizeConnectionId(baseId) || 'conexao';
  let candidate = seed;
  let sequence = 2;

  while (runtimes.has(candidate)) {
    candidate = `${seed}-${sequence}`;
    sequence += 1;
  }

  return candidate;
}

function suggestConnectionName(name, phone) {
  const trimmedName = String(name || '').trim();
  if (trimmedName) return trimmedName;

  const digits = String(phone || '').replace(/\D/g, '');
  if (digits) return `Numero ${digits}`;

  return 'Nova conexao';
}

async function createConnection({ name, phone }) {
  const digits = String(phone || '').replace(/\D/g, '');
  const finalName = suggestConnectionName(name, digits);
  const baseId = digits ? `num-${digits}` : finalName;
  const connectionId = ensureUniqueConnectionId(baseId);

  const meta = {
    id: connectionId,
    name: finalName,
    phone: digits,
    createdAt: Date.now()
  };

  connectionRegistry.items.push(meta);
  const runtime = createRuntime(meta);
  runtimes.set(meta.id, runtime);

  await ensureRuntimeStorage(runtime);
  await saveConnectionRegistry();
  await saveChatbotRegistry();

  emitConnectionState(runtime);
  emitChatList(runtime);
  emitConnectionsList();

  return runtime;
}

async function migrateLegacyPrincipalStoreIfNeeded() {
  const principalStore = getRuntimeStoreFile(DEFAULT_CONNECTION_ID);

  if (await fileExists(principalStore)) {
    return;
  }

  if (!(await fileExists(LEGACY_STORE_FILE))) {
    return;
  }

  await fs.mkdir(STORES_DIR, { recursive: true });
  await fs.copyFile(LEGACY_STORE_FILE, principalStore);
}

async function migrateLegacyPrincipalSessionIfNeeded() {
  const principalSessionDir = getRuntimeSessionDir(DEFAULT_CONNECTION_ID);
  const principalCredsPath = path.join(principalSessionDir, 'creds.json');

  if (await fileExists(principalCredsPath)) {
    return;
  }

  const legacyCredsPath = path.join(SESSION_DIR_PATH, 'creds.json');
  if (!(await fileExists(legacyCredsPath))) {
    return;
  }

  await fs.mkdir(principalSessionDir, { recursive: true });

  const entries = await fs.readdir(SESSION_DIR_PATH, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith('.json')) continue;

    const sourcePath = path.join(SESSION_DIR_PATH, entry.name);
    const targetPath = path.join(principalSessionDir, entry.name);
    await fs.copyFile(sourcePath, targetPath);
  }
}

async function loadConnectionRegistry() {
  await fs.mkdir(DATA_DIR, { recursive: true });

  let loadedItems = [];

  try {
    const raw = await fs.readFile(CONNECTIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw);

    if (parsed && Array.isArray(parsed.items)) {
      loadedItems = parsed.items;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error('Falha ao carregar conexoes salvas:', error);
    }
  }

  const normalizedItems = [];
  const usedIds = new Set();

  for (const item of loadedItems) {
    const id = sanitizeConnectionId(item?.id);
    if (!id || usedIds.has(id)) continue;

    const name = suggestConnectionName(item?.name, item?.phone);
    const phone = String(item?.phone || '').replace(/\D/g, '');

    normalizedItems.push({
      id,
      name,
      phone,
      createdAt: ensureNumber(item?.createdAt, Date.now())
    });

    usedIds.add(id);
  }

  if (!normalizedItems.length) {
    normalizedItems.push({
      id: DEFAULT_CONNECTION_ID,
      name: 'Principal',
      phone: '',
      createdAt: Date.now()
    });
  }

  connectionRegistry.items = normalizedItems;

  for (const item of connectionRegistry.items) {
    const runtime = createRuntime(item);
    runtimes.set(item.id, runtime);
  }

  await migrateLegacyPrincipalStoreIfNeeded();
  await migrateLegacyPrincipalSessionIfNeeded();

  for (const runtime of runtimes.values()) {
    await ensureRuntimeStorage(runtime);
    emitConnectionState(runtime);
    emitChatList(runtime);
  }

  await saveConnectionRegistry();
}

function getRuntimeOrNull(connectionId) {
  const normalizedId = sanitizeConnectionId(connectionId);
  if (!normalizedId) return null;
  return runtimes.get(normalizedId) || null;
}

function getDefaultRuntime() {
  return runtimes.get(DEFAULT_CONNECTION_ID) || runtimes.values().next().value || null;
}

function sendRuntimeNotFound(res) {
  return res.status(404).json({
    ok: false,
    message: 'Conexao nao encontrada.'
  });
}

function resolveRuntimeFromParam(req, res) {
  const runtime = getRuntimeOrNull(req.params.connectionId || req.params.id);
  if (!runtime) {
    sendRuntimeNotFound(res);
    return null;
  }

  return runtime;
}

async function sendQrForRuntime(runtime, res) {
  if (!runtime.connectionState.qrText) {
    return res.status(404).json({
      ok: false,
      message: 'QR nao disponivel no momento.'
    });
  }

  const pngBuffer = await QRCode.toBuffer(runtime.connectionState.qrText, {
    type: 'png',
    margin: 1,
    errorCorrectionLevel: 'M',
    scale: 8
  });

  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  return res.send(pngBuffer);
}

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use('/media', express.static(MEDIA_DIR, { maxAge: '7d' }));
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.static(path.join(__dirname, '..', 'public'), { etag: false, maxAge: 0 }));

app.get('/api/auth/me', (req, res) => {
  const session = readAuthSessionFromRequest(req);
  if (!session) {
    return res.json({
      ok: true,
      authenticated: false,
      user: null
    });
  }

  return res.json({
    ok: true,
    authenticated: true,
    user: session.username
  });
});

app.post('/api/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    return res.status(400).json({
      ok: false,
      message: 'Informe usuario e senha.'
    });
  }

  if (username !== AUTH_USER || password !== AUTH_PASS) {
    return res.status(401).json({
      ok: false,
      message: 'Usuario ou senha invalidos.'
    });
  }

  const token = createAuthSession(username);
  setAuthCookie(res, token);

  return res.json({
    ok: true,
    authenticated: true,
    user: username
  });
});

app.post('/api/auth/logout', (req, res) => {
  const session = readAuthSessionFromRequest(req);
  if (session?.token) {
    authSessions.delete(session.token);
  }

  clearAuthCookie(res);
  return res.json({ ok: true });
});

app.use('/api', (req, res, next) => {
  if (req.path.startsWith('/auth/')) {
    next();
    return;
  }

  if (!isRequestAuthenticated(req)) {
    res.status(401).json({
      ok: false,
      message: 'Sessao expirada. Faca login novamente.'
    });
    return;
  }

  next();
});

app.get('/api/health', (_req, res) => {
  const list = buildConnectionsList();
  const opened = list.filter((item) => item.state.connection === 'open').length;

  res.json({
    ok: true,
    now: new Date().toISOString(),
    totalConnections: list.length,
    openedConnections: opened,
    connections: list
  });
});

app.get('/api/connections', (_req, res) => {
  res.json({
    ok: true,
    connections: buildConnectionsList()
  });
});

app.post('/api/connections', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const phone = String(req.body?.phone || '').replace(/\D/g, '');

    if (!name && !phone) {
      return res.status(400).json({
        ok: false,
        message: 'Informe ao menos nome ou numero da conexao.'
      });
    }

    const runtime = await createConnection({ name, phone });

    return res.status(201).json({
      ok: true,
      connection: buildConnectionSummary(runtime)
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.get('/api/connections/:connectionId/state', (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  return res.json({
    ok: true,
    connectionId: runtime.meta.id,
    state: getPublicState(runtime)
  });
});

app.get('/api/connections/:connectionId/qr', async (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  try {
    return await sendQrForRuntime(runtime, res);
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.post('/api/connections/:connectionId/reconnect', async (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  try {
    await startWhatsApp(runtime.meta.id);
    return res.json({
      ok: true,
      message: 'Tentativa de reconexao iniciada.'
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.post('/api/connections/:connectionId/new-login', async (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  try {
    const previousToken = runtime.connectionState.qrToken;
    await forceNewLoginFlow(runtime);
    const newQrToken = await waitForQrTokenChange(runtime, previousToken, 15000);

    return res.json({
      ok: true,
      message: newQrToken
        ? 'Sessao resetada. Novo QR gerado.'
        : 'Sessao resetada. Aguardando emissao do novo QR.',
      qrToken: newQrToken,
      connectionId: runtime.meta.id
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.get('/api/connections/:connectionId/chats', (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  return res.json({
    ok: true,
    connectionId: runtime.meta.id,
    chats: buildChatList(runtime)
  });
});

app.get('/api/connections/:connectionId/chats/:jid/messages', (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  const jid = decodeURIComponent(req.params.jid || '');
  const chat = runtime.backupStore.chats[jid];

  if (!chat) {
    return res.status(404).json({
      ok: false,
      message: 'Conversa nao encontrada.'
    });
  }

  return res.json({
    ok: true,
    connectionId: runtime.meta.id,
    chat: {
      jid: chat.jid,
      name: chat.name || '',
      title: getContactTitle(chat.jid, chat.name),
      lastMessageAt: chat.lastMessageAt,
      lastMessagePreview: chat.lastMessagePreview || '',
      totalMessages: chat.messages.length
    },
    messages: chat.messages
  });
});

app.get('/api/connections/:connectionId/chatbot', (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  return res.json({
    ok: true,
    connectionId: runtime.meta.id,
    chatbot: getPublicChatbotConfig(runtime)
  });
});

app.patch('/api/connections/:connectionId/chatbot', async (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  if (typeof req.body?.enabled !== 'boolean') {
    return res.status(400).json({
      ok: false,
      message: 'Campo enabled deve ser booleano.'
    });
  }

  runtime.chatbot = sanitizeChatbotConfig({
    ...(runtime.chatbot || createDefaultChatbotConfig()),
    enabled: req.body.enabled
  });

  try {
    await saveChatbotRegistry();
    return res.json({
      ok: true,
      connectionId: runtime.meta.id,
      chatbot: getPublicChatbotConfig(runtime)
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.post('/api/connections/:connectionId/chatbot/rules', async (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  const nextRule = sanitizeChatbotRule({
    command: req.body?.command,
    matchMode: req.body?.matchMode,
    forwardTo: req.body?.forwardTo,
    replyText: req.body?.replyText,
    enabled: req.body?.enabled
  });

  if (!nextRule) {
    return res.status(400).json({
      ok: false,
      message: 'Informe comando e destino validos para criar a regra.'
    });
  }

  const config = sanitizeChatbotConfig(runtime.chatbot);

  if (config.rules.length >= MAX_CHATBOT_RULES_PER_CONNECTION) {
    return res.status(400).json({
      ok: false,
      message: `Limite de ${MAX_CHATBOT_RULES_PER_CONNECTION} regras por conexao atingido.`
    });
  }

  const duplicatedRule = config.rules.find((rule) =>
    rule.commandNormalized === nextRule.commandNormalized &&
    rule.matchMode === nextRule.matchMode &&
    rule.forwardTo === nextRule.forwardTo
  );

  if (duplicatedRule) {
    return res.status(409).json({
      ok: false,
      message: 'Ja existe uma regra igual cadastrada para esse comando e destino.'
    });
  }

  config.rules.push(nextRule);
  runtime.chatbot = sanitizeChatbotConfig(config);

  try {
    await saveChatbotRegistry();
    return res.status(201).json({
      ok: true,
      connectionId: runtime.meta.id,
      chatbot: getPublicChatbotConfig(runtime)
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.patch('/api/connections/:connectionId/chatbot/rules/:ruleId', async (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  if (typeof req.body?.enabled !== 'boolean') {
    return res.status(400).json({
      ok: false,
      message: 'Campo enabled deve ser booleano.'
    });
  }

  const config = sanitizeChatbotConfig(runtime.chatbot);
  const ruleId = sanitizeId(req.params.ruleId || '');
  const rule = config.rules.find((item) => item.id === ruleId);

  if (!rule) {
    return res.status(404).json({
      ok: false,
      message: 'Regra do chatbot nao encontrada.'
    });
  }

  rule.enabled = req.body.enabled;
  runtime.chatbot = sanitizeChatbotConfig(config);

  try {
    await saveChatbotRegistry();
    return res.json({
      ok: true,
      connectionId: runtime.meta.id,
      chatbot: getPublicChatbotConfig(runtime)
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.delete('/api/connections/:connectionId/chatbot/rules/:ruleId', async (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  const config = sanitizeChatbotConfig(runtime.chatbot);
  const ruleId = sanitizeId(req.params.ruleId || '');
  const filtered = config.rules.filter((item) => item.id !== ruleId);

  if (filtered.length === config.rules.length) {
    return res.status(404).json({
      ok: false,
      message: 'Regra do chatbot nao encontrada.'
    });
  }

  runtime.chatbot = sanitizeChatbotConfig({
    ...config,
    rules: filtered
  });

  try {
    await saveChatbotRegistry();
    return res.json({
      ok: true,
      connectionId: runtime.meta.id,
      chatbot: getPublicChatbotConfig(runtime)
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.post('/api/connections/:connectionId/chatbot/flows', async (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  const nextFlow = sanitizeChatbotFlow({
    name: req.body?.name,
    triggerCommand: req.body?.triggerCommand,
    matchMode: req.body?.matchMode,
    enabled: req.body?.enabled,
    actions: req.body?.actions
  });

  if (!nextFlow) {
    return res.status(400).json({
      ok: false,
      message: 'Flow invalido. Informe ao menos um bloco com gatilho e resposta.'
    });
  }

  const config = sanitizeChatbotConfig(runtime.chatbot);

  if (config.flows.length >= MAX_CHATBOT_FLOWS_PER_CONNECTION) {
    return res.status(400).json({
      ok: false,
      message: `Limite de ${MAX_CHATBOT_FLOWS_PER_CONNECTION} flows por conexao atingido.`
    });
  }

  const duplicatedFlow = config.flows.find((flow) =>
    flow.triggerCommandNormalized === nextFlow.triggerCommandNormalized &&
    flow.matchMode === nextFlow.matchMode &&
    flow.name.toLowerCase() === nextFlow.name.toLowerCase()
  );

  if (duplicatedFlow) {
    return res.status(409).json({
      ok: false,
      message: 'Ja existe um flow com esse nome e gatilho.'
    });
  }

  config.flows.push(nextFlow);
  runtime.chatbot = sanitizeChatbotConfig(config);

  try {
    await saveChatbotRegistry();
    return res.status(201).json({
      ok: true,
      connectionId: runtime.meta.id,
      chatbot: getPublicChatbotConfig(runtime)
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.patch('/api/connections/:connectionId/chatbot/flows/:flowId', async (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  const config = sanitizeChatbotConfig(runtime.chatbot);
  const flowId = sanitizeId(req.params.flowId || '');
  const index = config.flows.findIndex((item) => item.id === flowId);

  if (index < 0) {
    return res.status(404).json({
      ok: false,
      message: 'Flow do chatbot nao encontrado.'
    });
  }

  const current = config.flows[index];
  const merged = sanitizeChatbotFlow({
    id: current.id,
    name: req.body?.name ?? current.name,
    triggerCommand: req.body?.triggerCommand ?? current.triggerCommand,
    matchMode: req.body?.matchMode ?? current.matchMode,
    enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : current.enabled,
    actions: Array.isArray(req.body?.actions) ? req.body.actions : current.actions,
    createdAt: current.createdAt
  });

  if (!merged) {
    return res.status(400).json({
      ok: false,
      message: 'Flow invalido apos atualizacao.'
    });
  }

  config.flows[index] = merged;
  runtime.chatbot = sanitizeChatbotConfig(config);

  try {
    await saveChatbotRegistry();
    return res.json({
      ok: true,
      connectionId: runtime.meta.id,
      chatbot: getPublicChatbotConfig(runtime)
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.delete('/api/connections/:connectionId/chatbot/flows/:flowId', async (req, res) => {
  const runtime = resolveRuntimeFromParam(req, res);
  if (!runtime) return;

  const config = sanitizeChatbotConfig(runtime.chatbot);
  const flowId = sanitizeId(req.params.flowId || '');
  const filtered = config.flows.filter((item) => item.id !== flowId);

  if (filtered.length === config.flows.length) {
    return res.status(404).json({
      ok: false,
      message: 'Flow do chatbot nao encontrado.'
    });
  }

  runtime.chatbot = sanitizeChatbotConfig({
    ...config,
    flows: filtered
  });

  try {
    await saveChatbotRegistry();
    return res.json({
      ok: true,
      connectionId: runtime.meta.id,
      chatbot: getPublicChatbotConfig(runtime)
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

// Endpoints legados para compatibilidade com front antigo.
app.get('/api/qr', async (_req, res) => {
  const runtime = getDefaultRuntime();
  if (!runtime) return sendRuntimeNotFound(res);

  try {
    return await sendQrForRuntime(runtime, res);
  } catch (error) {
    return res.status(500).json({
      ok: false,
      message: error?.message || String(error)
    });
  }
});

app.get('/api/chats', (_req, res) => {
  const runtime = getDefaultRuntime();
  if (!runtime) return sendRuntimeNotFound(res);

  return res.json({
    ok: true,
    chats: buildChatList(runtime)
  });
});

app.get('/api/chats/:jid/messages', (req, res) => {
  const runtime = getDefaultRuntime();
  if (!runtime) return sendRuntimeNotFound(res);

  const jid = decodeURIComponent(req.params.jid || '');
  const chat = runtime.backupStore.chats[jid];

  if (!chat) {
    return res.status(404).json({
      ok: false,
      message: 'Conversa nao encontrada.'
    });
  }

  return res.json({
    ok: true,
    chat: {
      jid: chat.jid,
      name: chat.name || '',
      title: getContactTitle(chat.jid, chat.name),
      lastMessageAt: chat.lastMessageAt,
      lastMessagePreview: chat.lastMessagePreview || '',
      totalMessages: chat.messages.length
    },
    messages: chat.messages
  });
});

app.post('/api/reconnect', async (_req, res) => {
  const runtime = getDefaultRuntime();
  if (!runtime) return sendRuntimeNotFound(res);

  try {
    await startWhatsApp(runtime.meta.id);
    return res.json({ ok: true, message: 'Tentativa de reconexao iniciada.' });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error?.message || String(error) });
  }
});

app.post('/api/new-login', async (_req, res) => {
  const runtime = getDefaultRuntime();
  if (!runtime) return sendRuntimeNotFound(res);

  try {
    const previousToken = runtime.connectionState.qrToken;
    await forceNewLoginFlow(runtime);
    const newQrToken = await waitForQrTokenChange(runtime, previousToken, 15000);

    return res.json({
      ok: true,
      message: newQrToken
        ? 'Sessao resetada. Novo QR gerado.'
        : 'Sessao resetada. Aguardando emissao do novo QR.',
      qrToken: newQrToken
    });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error?.message || String(error) });
  }
});

io.use((socket, next) => {
  const session = readAuthSessionFromRequest({
    headers: {
      cookie: socket.handshake?.headers?.cookie || ''
    }
  });

  if (!session) {
    next(new Error('unauthorized'));
    return;
  }

  socket.data.authUser = session.username;
  next();
});

io.on('connection', (client) => {
  client.emit('connections:list', buildConnectionsList());

  for (const runtime of runtimes.values()) {
    client.emit('connection:state', {
      connectionId: runtime.meta.id,
      state: getPublicState(runtime)
    });
  }
});

async function bootstrap() {
  await fs.mkdir(MEDIA_DIR, { recursive: true });
  await fs.mkdir(STORES_DIR, { recursive: true });
  await fs.mkdir(SESSION_INSTANCES_DIR, { recursive: true });

  await loadConnectionRegistry();
  await loadChatbotRegistry();
  emitConnectionsList();

  server.listen(PORT, '0.0.0.0', async () => {
    console.log(`Painel web iniciado em http://localhost:${PORT}`);

    let index = 0;
    for (const runtime of runtimes.values()) {
      const delayMs = index * 1200;
      setTimeout(() => {
        startWhatsApp(runtime.meta.id).catch((error) => {
          console.error(`[${runtime.meta.id}] Falha ao iniciar conexao:`, error);
        });
      }, delayMs);
      index += 1;
    }
  });
}

bootstrap().catch((error) => {
  console.error('Erro fatal ao iniciar projeto:', error);
  process.exit(1);
});
