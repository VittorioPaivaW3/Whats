const statusBadge = document.getElementById('statusBadge');
const statusText = document.getElementById('statusText');
const accountText = document.getElementById('accountText');
const statusRow = document.querySelector('.status-row');
const loginButton = document.getElementById('loginButton');
const reconnectButton = document.getElementById('reconnectButton');
const connectionQrButton = document.getElementById('connectionQrButton');

const connectionSelect = document.getElementById('connectionSelect');
const connectionCount = document.getElementById('connectionCount');
const connectionCards = document.getElementById('connectionCards');
const connectionForm = document.getElementById('connectionForm');
const connectionNameInput = document.getElementById('connectionNameInput');
const connectionPhoneInput = document.getElementById('connectionPhoneInput');

const navConnections = document.getElementById('navConnections');
const navChat = document.getElementById('navChat');
const navChatbot = document.getElementById('navChatbot');
const connectionsView = document.getElementById('connectionsView');
const chatView = document.getElementById('chatView');
const chatbotView = document.getElementById('chatbotView');

const chatList = document.getElementById('chatList');
const chatCount = document.getElementById('chatCount');
const chatTitle = document.getElementById('chatTitle');
const chatSubtitle = document.getElementById('chatSubtitle');
const messageList = document.getElementById('messageList');

const qrPanel = document.getElementById('qrPanel');
const qrImage = document.getElementById('qrImage');
const qrTitle = document.getElementById('qrTitle');
const qrConnectButton = document.getElementById('qrConnectButton');
const qrCloseButton = document.getElementById('qrCloseButton');

const authPanel = document.getElementById('authPanel');
const authForm = document.getElementById('authForm');
const authUserInput = document.getElementById('authUserInput');
const authPassInput = document.getElementById('authPassInput');
const authSubmitButton = document.getElementById('authSubmitButton');
const authMessage = document.getElementById('authMessage');

const chatbotEnabledInput = document.getElementById('chatbotEnabledInput');
const chatbotFlowFab = document.getElementById('chatbotFlowFab');
const chatbotFlowPicker = document.getElementById('chatbotFlowPicker');
const chatbotFlowPickerList = document.getElementById('chatbotFlowPickerList');
const chatbotFlowDraftList = document.getElementById('chatbotFlowDraftList');
const chatbotSaveFlowButton = document.getElementById('chatbotSaveFlowButton');
const chatbotClearFlowDraftButton = document.getElementById('chatbotClearFlowDraftButton');
const chatbotDeleteFlowButton = document.getElementById('chatbotDeleteFlowButton');
const chatbotFlowMessage = document.getElementById('chatbotFlowMessage');
const chatbotNodeFab = document.getElementById('chatbotNodeFab');
const chatbotNodeModal = document.getElementById('chatbotNodeModal');
const chatbotNodeModalTitle = document.getElementById('chatbotNodeModalTitle');
const chatbotNodeForm = document.getElementById('chatbotNodeForm');
const chatbotNodeLabelInput = document.getElementById('chatbotNodeLabelInput');
const chatbotNodeTriggersInput = document.getElementById('chatbotNodeTriggersInput');
const chatbotNodeReplyTextInput = document.getElementById('chatbotNodeReplyTextInput');
const chatbotNodeNextActionField = document.getElementById('chatbotNodeNextActionField');
const chatbotNodeNextActionInput = document.getElementById('chatbotNodeNextActionInput');
const chatbotNodeDeleteButton = document.getElementById('chatbotNodeDeleteButton');
const chatbotNodeCancelButton = document.getElementById('chatbotNodeCancelButton');

const stateLabels = {
  idle: 'Aguardando',
  starting: 'Inicializando',
  connecting: 'Conectando',
  qr: 'Aguardando QR',
  open: 'Conectado',
  reconnecting: 'Reconectando',
  closed: 'Desconectado',
  error: 'Erro'
};

let isAuthenticated = false;
let authUser = null;
let socket = null;

let currentView = 'connections';
let connections = [];
const connectionStates = new Map();
let selectedConnectionId = localStorage.getItem('zap:selectedConnection') || null;

let currentChats = [];
let selectedJid = null;
let refreshTimer = null;
let qrRetryTimer = null;
let qrConnectionId = null;
let currentChatbotConfig = {
  enabled: false,
  rules: [],
  flows: []
};
let chatbotFlowDraftActions = [];
let chatbotDraftConnectionId = null;
let chatbotEditingFlowId = null;
let chatbotNodeEditId = null;
let chatbotNodeModalMode = 'create';
let chatbotPointerDrag = null;
let chatbotLinkDrag = null;
let chatbotFlowPickerOpen = false;
const FLOW_STAGE_MIN_WIDTH = 1800;
const FLOW_STAGE_MIN_HEIGHT = 980;
const FLOW_STAGE_NODE_X_MARGIN = 520;
const FLOW_STAGE_NODE_Y_MARGIN = 280;
const FLOW_STAGE_EXTRA_WIDTH_PER_NODE = 220;

function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatDateTime(timestamp) {
  if (!timestamp) return '--';
  return new Date(timestamp).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatConnectionLabel(connection) {
  if (!connection) return 'Conexao';
  if (connection.name) return connection.name;
  if (connection.phone) return connection.phone;
  return connection.id || 'Conexao';
}

function formatConnectionSubtitle(connection) {
  const phone = connection.phone ? `Numero: ${connection.phone}` : 'Numero nao informado';
  const createdAt = connection.createdAt ? `Criada: ${formatDateTime(connection.createdAt)}` : '';
  return createdAt ? `${phone} | ${createdAt}` : phone;
}

function formatContact(chat) {
  return chat.title || chat.name || String(chat.jid || '').split('@')[0] || 'Contato';
}

function formatJidLabel(value) {
  const jid = String(value || '').trim();
  if (!jid) return '-';

  if (jid.endsWith('@s.whatsapp.net')) {
    return jid.replace('@s.whatsapp.net', '');
  }

  return jid;
}

function createDraftAction(type) {
  const actionId = `draft_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  return {
    id: actionId,
    type: 'reply',
    triggers: [],
    text: '',
    nextIds: [],
    nextId: '',
    ui: {
      x: 420,
      y: 120
    }
  };
}

function ensureActionUi(action, index) {
  const defaultX = 420 + index * 300;
  const defaultY = 120 + (index % 2) * 70;
  const parsedNextIds = Array.isArray(action?.nextIds)
    ? action.nextIds
    : [action?.nextId];
  const nextIds = [];
  const nextSeen = new Set();
  for (const item of parsedNextIds) {
    const nextId = String(item || '').trim();
    if (!nextId) continue;
    if (nextId === String(action?.id || '').trim()) continue;
    if (nextSeen.has(nextId)) continue;
    nextSeen.add(nextId);
    nextIds.push(nextId);
  }
  const triggers = Array.isArray(action?.triggers)
    ? action.triggers.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 20)
    : [];

  return {
    ...action,
    type: 'reply',
    triggers,
    nextIds,
    nextId: nextIds[0] || '',
    ui: {
      x: Number.isFinite(Number(action?.ui?.x)) ? Number(action.ui.x) : defaultX,
      y: Number.isFinite(Number(action?.ui?.y)) ? Number(action.ui.y) : defaultY
    }
  };
}

function normalizeNodeLabel(action) {
  if (action?.label) return String(action.label);
  return 'Bloco';
}

function getActionOptionLabel(action, index) {
  return `${index + 1}. ${normalizeNodeLabel(action)}`;
}

function rebuildNodeNextActionOptions(excludeId = '', selectedNextIds = []) {
  if (!chatbotNodeNextActionInput) return;

  const normalizedExcludeId = String(excludeId || '').trim();
  const normalizedSelectedList = Array.isArray(selectedNextIds)
    ? selectedNextIds.map((item) => String(item || '').trim()).filter(Boolean)
    : String(selectedNextIds || '').trim()
      ? [String(selectedNextIds || '').trim()]
      : [];
  const selectedSet = new Set(normalizedSelectedList);
  const fragment = document.createDocumentFragment();
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = 'Fim do flow';
  fragment.appendChild(empty);

  for (const [index, action] of chatbotFlowDraftActions.entries()) {
    if (normalizedExcludeId && action.id === normalizedExcludeId) continue;

    const option = document.createElement('option');
    option.value = action.id;
    option.textContent = getActionOptionLabel(action, index);
    fragment.appendChild(option);
  }

  chatbotNodeNextActionInput.innerHTML = '';
  chatbotNodeNextActionInput.appendChild(fragment);

  for (const option of chatbotNodeNextActionInput.options) {
    if (!option.value) {
      option.selected = selectedSet.size === 0;
      continue;
    }
    option.selected = selectedSet.has(option.value);
  }
}

function resolveActionNextIds(actions, actionMap, index) {
  const action = actions[index];
  if (!action) return [];

  const parsed = Array.isArray(action.nextIds) ? action.nextIds : [action.nextId];
  const nextIds = [];
  const seen = new Set();
  for (const candidate of parsed) {
    const nextId = String(candidate || '').trim();
    if (!nextId) continue;
    if (nextId === action.id) continue;
    if (!actionMap.has(nextId)) continue;
    if (seen.has(nextId)) continue;
    seen.add(nextId);
    nextIds.push(nextId);
  }
  return nextIds;
}

function parseTriggersInput(rawValue) {
  const pieces = String(rawValue || '')
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
  return [...new Set(pieces)].slice(0, 20);
}

function resetNodeDragState() {
  chatbotPointerDrag = null;
}

function resetLinkDragState() {
  chatbotLinkDrag = null;
}

function setFlowPickerOpen(open) {
  chatbotFlowPickerOpen = Boolean(open);
  if (chatbotFlowPicker) {
    chatbotFlowPicker.hidden = !chatbotFlowPickerOpen;
  }
}

function toggleFlowPicker() {
  setFlowPickerOpen(!chatbotFlowPickerOpen);
}

function clearChatbotUi() {
  currentChatbotConfig = {
    enabled: false,
    rules: [],
    flows: []
  };
  chatbotFlowDraftActions = [];
  chatbotDraftConnectionId = null;
  chatbotEditingFlowId = null;
  chatbotNodeEditId = null;
  chatbotNodeModalMode = 'create';
  resetNodeDragState();
  resetLinkDragState();

  if (chatbotEnabledInput) {
    chatbotEnabledInput.checked = false;
    chatbotEnabledInput.disabled = true;
  }
  if (chatbotFlowDraftList) {
    chatbotFlowDraftList.innerHTML = '<p class="placeholder">Clique no botao + para criar blocos.</p>';
  }
  if (chatbotFlowPickerList) {
    chatbotFlowPickerList.innerHTML = '<p class="placeholder">Nenhum flow salvo.</p>';
  }
  setFlowPickerOpen(false);
  if (chatbotFlowMessage) {
    chatbotFlowMessage.textContent = '';
  }
  if (chatbotNodeModal) {
    chatbotNodeModal.hidden = true;
  }
}

function setChatbotLoadingState(loading) {
  const shouldDisable = loading || !isAuthenticated || !selectedConnectionId;

  if (chatbotEnabledInput) chatbotEnabledInput.disabled = shouldDisable;
  if (chatbotFlowFab) chatbotFlowFab.disabled = shouldDisable;
  if (chatbotSaveFlowButton) chatbotSaveFlowButton.disabled = shouldDisable;
  if (chatbotClearFlowDraftButton) chatbotClearFlowDraftButton.disabled = shouldDisable;
  if (chatbotDeleteFlowButton) chatbotDeleteFlowButton.disabled = shouldDisable || !chatbotEditingFlowId;
  if (chatbotNodeFab) chatbotNodeFab.disabled = shouldDisable;
  if (chatbotFlowPicker) {
    chatbotFlowPicker.classList.toggle('is-disabled', shouldDisable);
  }
  if (shouldDisable && chatbotFlowPickerOpen) {
    setFlowPickerOpen(false);
  }

  if (chatbotFlowDraftList) {
    chatbotFlowDraftList.classList.toggle('is-disabled', shouldDisable);
  }
}

function getConnectionById(connectionId) {
  return connections.find((item) => item.id === connectionId) || null;
}

function getConnectionState(connectionId) {
  return connectionStates.get(connectionId) || null;
}

function ensureSelectedConnection() {
  if (selectedConnectionId && getConnectionById(selectedConnectionId)) {
    return;
  }

  selectedConnectionId = connections[0]?.id || null;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    cache: 'no-store',
    ...options
  });
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(payload.message || 'Falha na requisicao.');
    error.status = response.status;
    throw error;
  }

  return payload;
}

function openAuthPanel(message = '') {
  authPanel.hidden = false;
  authMessage.textContent = message;
}

function closeAuthPanel() {
  authPanel.hidden = true;
  authMessage.textContent = '';
}

function clearUiForLogout() {
  currentChats = [];
  selectedJid = null;
  chatList.innerHTML = '';
  chatTitle.textContent = 'Selecione uma conversa';
  chatSubtitle.textContent = 'As mensagens do contato aparecerao aqui.';
  renderMessages([]);
  clearChatbotUi();
}

function setActionButtonsDisabled(disabled) {
  if (reconnectButton) reconnectButton.disabled = disabled || !isAuthenticated;
  if (connectionQrButton) connectionQrButton.disabled = disabled || !isAuthenticated;
  if (qrConnectButton) qrConnectButton.disabled = disabled || !isAuthenticated;
  if (authSubmitButton) authSubmitButton.disabled = disabled;
}

function updateLoginButton() {
  if (!loginButton) return;
  loginButton.textContent = isAuthenticated ? 'Sair' : 'Entrar';
}

function updateChatScrollLock() {
  const isChatView = isAuthenticated && currentView === 'chat';
  const isChatbotView = isAuthenticated && currentView === 'chatbot';

  document.body.classList.toggle('chat-view-active', isChatView);
  document.body.classList.toggle('chatbot-view-active', isChatbotView);

  if (statusRow) {
    statusRow.hidden = isChatbotView;
  }
}

function switchView(view) {
  if (!isAuthenticated) {
    currentView = 'connections';
    openAuthPanel('Faca login para acessar o painel.');
  } else {
    currentView = ['chat', 'chatbot'].includes(view) ? view : 'connections';
  }

  if (navConnections) navConnections.classList.toggle('active', currentView === 'connections');
  if (navChat) navChat.classList.toggle('active', currentView === 'chat');
  if (navChatbot) navChatbot.classList.toggle('active', currentView === 'chatbot');

  if (connectionsView) connectionsView.hidden = currentView !== 'connections';
  if (chatView) chatView.hidden = currentView !== 'chat';
  if (chatbotView) chatbotView.hidden = currentView !== 'chatbot';
  updateChatScrollLock();

  if (currentView !== 'chatbot') {
    setFlowPickerOpen(false);
  }

  if (currentView === 'chat' && selectedConnectionId && isAuthenticated) {
    loadChats().catch((error) => {
      console.error(error);
    });
  }

  if (currentView === 'chatbot' && selectedConnectionId && isAuthenticated) {
    loadChatbotConfig().catch((error) => {
      console.error(error);
    });
  }
}

function renderConnectionSelect() {
  connectionSelect.innerHTML = '';

  if (!connections.length) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Sem conexoes cadastradas';
    connectionSelect.appendChild(option);
    connectionSelect.disabled = true;
    return;
  }

  connectionSelect.disabled = false;

  const fragment = document.createDocumentFragment();
  for (const connection of connections) {
    const option = document.createElement('option');
    option.value = connection.id;

    const state = connection.state || getConnectionState(connection.id);
    const stateLabel = stateLabels[state?.connection || 'idle'] || (state?.connection || 'Aguardando');
    option.textContent = `${formatConnectionLabel(connection)} (${stateLabel})`;

    fragment.appendChild(option);
  }

  connectionSelect.appendChild(fragment);

  if (selectedConnectionId && connections.some((item) => item.id === selectedConnectionId)) {
    connectionSelect.value = selectedConnectionId;
  } else {
    connectionSelect.value = connections[0].id;
    selectedConnectionId = connections[0].id;
  }
}

function renderSelectedStatus() {
  if (!isAuthenticated) {
    statusBadge.dataset.state = 'idle';
    statusBadge.textContent = stateLabels.idle;
    statusText.textContent = 'Login necessario para acessar o painel.';
    accountText.textContent = 'Conta: -';
    reconnectButton.disabled = true;
    if (connectionQrButton) connectionQrButton.disabled = true;
    return;
  }

  const selectedConnection = getConnectionById(selectedConnectionId);
  const state = selectedConnection?.state || getConnectionState(selectedConnectionId);

  const stateKey = state?.connection || 'idle';
  statusBadge.dataset.state = stateKey;
  statusBadge.textContent = stateLabels[stateKey] || stateKey;

  if (!selectedConnection) {
    statusText.textContent = 'Nenhuma conexao selecionada.';
    accountText.textContent = `Conta: ${authUser || '-'}`;
    reconnectButton.disabled = true;
    if (connectionQrButton) connectionQrButton.disabled = true;
    return;
  }

  statusText.textContent = state?.statusText || 'Sem atualizacao no momento.';
  accountText.textContent = `Conta: ${state?.userId || authUser || '-'}`;
  reconnectButton.disabled = false;
  if (connectionQrButton) connectionQrButton.disabled = false;
}

function renderConnectionCards() {
  connectionCards.innerHTML = '';
  connectionCount.textContent = String(connections.length);

  if (!connections.length) {
    const empty = document.createElement('p');
    empty.className = 'placeholder';
    empty.textContent = 'Cadastre o primeiro numero para iniciar.';
    connectionCards.appendChild(empty);
    return;
  }

  const fragment = document.createDocumentFragment();

  for (const connection of connections) {
    const state = connection.state || getConnectionState(connection.id) || { connection: 'idle' };
    const isSelected = connection.id === selectedConnectionId;

    const card = document.createElement('article');
    card.className = `connection-card${isSelected ? ' active' : ''}`;

    card.innerHTML = `
      <div class="connection-head">
        <div>
          <h3>${escapeHtml(formatConnectionLabel(connection))}</h3>
          <p>${escapeHtml(formatConnectionSubtitle(connection))}</p>
        </div>
        <span class="badge" data-state="${escapeHtml(state.connection || 'idle')}">
          ${escapeHtml(stateLabels[state.connection || 'idle'] || state.connection || 'Aguardando')}
        </span>
      </div>
      <p class="connection-meta">Conta ativa: ${escapeHtml(state.userId || '-')}</p>
      <p class="connection-meta">Conversas salvas: ${escapeHtml(String(connection.totalChats || 0))}</p>
      <div class="connection-actions">
        <button class="btn btn-connect" data-action="use-chat" data-id="${escapeHtml(connection.id)}" type="button">Usar no chat</button>
        <button class="btn btn-connect" data-action="new-qr" data-id="${escapeHtml(connection.id)}" type="button">Novo QR</button>
        <button class="btn btn-reconnect" data-action="open-qr" data-id="${escapeHtml(connection.id)}" type="button">Abrir QR</button>
        <button class="btn btn-reconnect" data-action="reconnect" data-id="${escapeHtml(connection.id)}" type="button">Reconectar</button>
      </div>
    `;

    fragment.appendChild(card);
  }

  connectionCards.appendChild(fragment);
}

function summarizeEditVersion(editItem) {
  if (!editItem || typeof editItem !== 'object') {
    return '[Mensagem]';
  }

  if (editItem.previousSummary) {
    return String(editItem.previousSummary);
  }

  const previousText = String(editItem.previousText || '').trim();
  if (previousText) return previousText;

  const previousType = editItem.previousType;
  if (previousType === 'image') return '[Foto]';
  if (previousType === 'audio') return '[Audio]';
  if (previousType === 'sticker') return '[Figurinha]';
  if (previousType === 'video') return '[Video]';

  return '[Mensagem]';
}

function createMessageElement(message) {
  const direction = message.direction === 'outgoing' ? 'outgoing' : 'incoming';
  const wrapper = document.createElement('article');
  wrapper.className = `message ${direction}${message.isDeleted ? ' deleted' : ''}`;

  const meta = document.createElement('div');
  meta.className = 'message-meta';
  const directionLabel = direction === 'outgoing' ? 'enviada' : 'recebida';
  const typeLabel = message.type || 'mensagem';
  const statusLabel = message.isDeleted ? 'apagada' : (message.isEdited ? 'editada' : '');
  const metaLabel = statusLabel
    ? `${directionLabel} - ${typeLabel} - ${statusLabel}`
    : `${directionLabel} - ${typeLabel}`;
  meta.innerHTML = `<span>${escapeHtml(metaLabel)}</span><span>${escapeHtml(formatDateTime(message.timestamp))}</span>`;
  wrapper.appendChild(meta);

  const mediaWrap = document.createElement('div');
  mediaWrap.className = 'message-media';

  if (message.type === 'image' && message.media?.url) {
    const image = document.createElement('img');
    image.src = message.media.url;
    image.alt = 'Imagem enviada';
    image.loading = 'lazy';
    mediaWrap.appendChild(image);
  }

  if (message.type === 'sticker' && message.media?.url) {
    const sticker = document.createElement('img');
    sticker.src = message.media.url;
    sticker.alt = 'Figurinha';
    sticker.className = 'sticker';
    sticker.loading = 'lazy';
    mediaWrap.appendChild(sticker);
  }

  if (message.type === 'audio' && message.media?.url) {
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.src = message.media.url;
    mediaWrap.appendChild(audio);
  }

  if (message.type === 'video' && message.media?.url) {
    const video = document.createElement('video');
    video.controls = true;
    video.src = message.media.url;
    mediaWrap.appendChild(video);
  }

  if (mediaWrap.childElementCount > 0) {
    wrapper.appendChild(mediaWrap);
  }

  if (message.text) {
    const text = document.createElement('p');
    text.className = 'message-text';
    text.textContent = message.text;
    wrapper.appendChild(text);
  }

  if (message.isEdited && message.editedAt) {
    const editedNote = document.createElement('p');
    editedNote.className = 'edited-note';
    const editsCount = Array.isArray(message.edits) ? message.edits.length : 0;
    editedNote.textContent = editsCount > 0
      ? `Editada em ${formatDateTime(message.editedAt)} (${editsCount} versao(oes) anterior(es))`
      : `Editada em ${formatDateTime(message.editedAt)}`;
    wrapper.appendChild(editedNote);
  }

  if (Array.isArray(message.edits) && message.edits.length > 0) {
    const historyWrap = document.createElement('div');
    historyWrap.className = 'edit-history';

    const historyTitle = document.createElement('p');
    historyTitle.className = 'edit-history-title';
    historyTitle.textContent = 'Versoes anteriores';
    historyWrap.appendChild(historyTitle);

    const historyList = document.createElement('ul');
    historyList.className = 'edit-history-list';

    const versions = message.edits.slice(-3).reverse();
    for (const editItem of versions) {
      const item = document.createElement('li');
      item.className = 'edit-history-item';

      const summary = summarizeEditVersion(editItem);
      const editedAtText = editItem?.editedAt ? ` (${formatDateTime(editItem.editedAt)})` : '';
      item.textContent = `Antes: ${summary}${editedAtText}`;
      historyList.appendChild(item);
    }

    historyWrap.appendChild(historyList);
    wrapper.appendChild(historyWrap);
  }

  if (message.isDeleted) {
    const deletedNote = document.createElement('p');
    deletedNote.className = 'deleted-note';
    deletedNote.textContent = message.deletedAt
      ? `Apagada em ${formatDateTime(message.deletedAt)}`
      : 'Mensagem apagada pelo usuario.';
    wrapper.appendChild(deletedNote);
  }

  if (!message.text && mediaWrap.childElementCount === 0) {
    const fallback = document.createElement('p');
    fallback.className = 'message-text';
    fallback.textContent = '[Mensagem sem visualizacao suportada]';
    wrapper.appendChild(fallback);
  }

  return wrapper;
}

function renderMessages(messages) {
  messageList.innerHTML = '';

  if (!messages.length) {
    const empty = document.createElement('p');
    empty.className = 'placeholder';
    empty.textContent = 'Sem mensagens nesse contato ainda.';
    messageList.appendChild(empty);
    return;
  }

  const fragment = document.createDocumentFragment();

  for (const message of messages) {
    fragment.appendChild(createMessageElement(message));
  }

  messageList.appendChild(fragment);
  messageList.scrollTop = messageList.scrollHeight;
}

function renderChatList() {
  chatList.innerHTML = '';
  chatCount.textContent = String(currentChats.length);

  if (!currentChats.length) {
    const empty = document.createElement('p');
    empty.className = 'placeholder';
    empty.textContent = 'Nenhuma conversa recebida ainda.';
    chatList.appendChild(empty);
    return;
  }

  const fragment = document.createDocumentFragment();

  for (const chat of currentChats) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `chat-item${chat.jid === selectedJid ? ' active' : ''}`;
    button.dataset.jid = chat.jid;

    button.innerHTML = `
      <div class="chat-main-row">
        <span class="chat-title">${escapeHtml(formatContact(chat))}</span>
        <span class="chat-time">${escapeHtml(formatDateTime(chat.lastMessageAt))}</span>
      </div>
      <p class="chat-preview">${escapeHtml(chat.lastMessagePreview || 'Sem preview')}</p>
    `;

    fragment.appendChild(button);
  }

  chatList.appendChild(fragment);
}

function renderChatbotFlowSelect() {
  const flows = Array.isArray(currentChatbotConfig.flows) ? currentChatbotConfig.flows : [];

  if (chatbotFlowPickerList) {
    chatbotFlowPickerList.innerHTML = '';

    if (!flows.length) {
      chatbotFlowPickerList.innerHTML = '<p class="placeholder">Nenhum flow salvo.</p>';
    } else {
      const fragment = document.createDocumentFragment();
      for (const flow of flows) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `chatbot-flow-picker-item${flow.id === chatbotEditingFlowId ? ' active' : ''}`;
        button.dataset.flowId = flow.id;
        const triggerLabel = String(flow.triggerCommand || '').trim();
        button.innerHTML = `
          <strong>${escapeHtml(flow.name || flow.id)}</strong>
          <small>${escapeHtml(triggerLabel ? `gatilho: ${triggerLabel}` : 'sem gatilho')}</small>
        `;
        fragment.appendChild(button);
      }
      chatbotFlowPickerList.appendChild(fragment);
    }
  }
}

function createBezierPath(x1, y1, x2, y2) {
  const delta = Math.max(80, Math.abs(x2 - x1) * 0.45);
  const c1x = x1 + delta;
  const c1y = y1;
  const c2x = x2 - delta;
  const c2y = y2;
  return `M ${x1} ${y1} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${x2} ${y2}`;
}

function getStagePointFromClient(clientX, clientY) {
  if (!chatbotFlowDraftList) return { x: 0, y: 0 };

  const rect = chatbotFlowDraftList.getBoundingClientRect();
  return {
    x: Math.max(0, clientX - rect.left + chatbotFlowDraftList.scrollLeft),
    y: Math.max(0, clientY - rect.top + chatbotFlowDraftList.scrollTop)
  };
}

function getStageAnchorFromElement(element, horizontal = 'center', vertical = 'center') {
  if (!chatbotFlowDraftList || !element) return null;

  const stageRect = chatbotFlowDraftList.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();

  let x = elementRect.left - stageRect.left + chatbotFlowDraftList.scrollLeft;
  let y = elementRect.top - stageRect.top + chatbotFlowDraftList.scrollTop;

  if (horizontal === 'right') {
    x += elementRect.width;
  } else if (horizontal === 'center') {
    x += elementRect.width / 2;
  }

  if (vertical === 'bottom') {
    y += elementRect.height;
  } else if (vertical === 'center') {
    y += elementRect.height / 2;
  }

  return { x, y };
}

function getFlowStageSize(actions = chatbotFlowDraftActions) {
  const actionList = Array.isArray(actions) ? actions : [];
  const farthestNodeX = actionList.reduce((maxX, action) => (
    Math.max(maxX, Number(action?.ui?.x || 0))
  ), 0);
  const farthestNodeY = actionList.reduce((maxY, action) => (
    Math.max(maxY, Number(action?.ui?.y || 0))
  ), 0);
  const progressiveWidth = FLOW_STAGE_MIN_WIDTH
    + Math.max(0, actionList.length - 4) * FLOW_STAGE_EXTRA_WIDTH_PER_NODE;
  const contentWidth = farthestNodeX + FLOW_STAGE_NODE_X_MARGIN;
  const contentHeight = farthestNodeY + FLOW_STAGE_NODE_Y_MARGIN;

  if (!chatbotFlowDraftList) {
    return {
      width: Math.max(FLOW_STAGE_MIN_WIDTH, progressiveWidth, contentWidth),
      height: Math.max(FLOW_STAGE_MIN_HEIGHT, contentHeight)
    };
  }

  return {
    width: Math.max(chatbotFlowDraftList.clientWidth, FLOW_STAGE_MIN_WIDTH, progressiveWidth, contentWidth),
    height: Math.max(chatbotFlowDraftList.clientHeight, FLOW_STAGE_MIN_HEIGHT, contentHeight)
  };
}

function getNodeAnchor(action, side = 'output', metrics = null) {
  const xBase = Number(action?.ui?.x || 0);
  const width = Number(metrics?.width || 280);
  const height = Number(metrics?.height || 100);
  const yBase = Number(action?.ui?.y || 0) + height / 2;
  if (side === 'input') {
    return { x: xBase, y: yBase };
  }
  return { x: xBase + width, y: yBase };
}

function getActionPreview(action) {
  const triggers = Array.isArray(action.triggers) ? action.triggers : [];
  const triggerPreview = triggers.length ? `Gatilhos: ${triggers.join(', ')}` : 'Gatilhos: [automatico pelo bloco anterior]';
  const responsePreview = action.text || '[Resposta vazia]';
  const nextIds = Array.isArray(action.nextIds) ? action.nextIds : (action.nextId ? [action.nextId] : []);
  const connectionPreview = `Conexoes de saida: ${nextIds.length}`;
  return `${triggerPreview}\n${connectionPreview}\n${responsePreview}`;
}

function renderChatbotFlowDraft() {
  if (!chatbotFlowDraftList) return;

  chatbotFlowDraftList.innerHTML = '';

  if (!chatbotFlowDraftActions.length) {
    chatbotFlowDraftList.innerHTML = '<p class="placeholder">Clique no botao + para criar blocos.</p>';
    return;
  }

  const stageSize = getFlowStageSize(actionsWithUi);
  const stageWidth = stageSize.width;
  const stageHeight = stageSize.height;
  const stagePadding = 24;
  const nodeWidth = 280;

  const actionsWithUi = chatbotFlowDraftActions.map((action, index) => ensureActionUi(action, index));
  chatbotFlowDraftActions = actionsWithUi;

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('chatbot-canvas-links');
  svg.setAttribute('width', String(stageWidth));
  svg.setAttribute('height', String(stageHeight));
  svg.setAttribute('viewBox', `0 0 ${stageWidth} ${stageHeight}`);
  svg.style.width = `${stageWidth}px`;
  svg.style.height = `${stageHeight}px`;

  const startPill = document.createElement('div');
  startPill.className = 'chatbot-canvas-start-pill';
  const firstAction = actionsWithUi[0] || null;
  const startTriggers = Array.isArray(firstAction?.triggers) && firstAction.triggers.length
    ? firstAction.triggers.join(', ')
    : '[defina gatilho no primeiro bloco]';
  startPill.innerHTML = `Quando mensagem do chat chegar<small>${escapeHtml(startTriggers)}</small>`;
  startPill.style.left = `${stagePadding}px`;
  startPill.style.top = `${Math.max(stagePadding, stageHeight / 2 - 22)}px`;

  chatbotFlowDraftList.appendChild(svg);
  chatbotFlowDraftList.appendChild(startPill);

  let startAnchor = {
    x: stagePadding + 120,
    y: Math.max(stagePadding, stageHeight / 2)
  };
  const actionMap = new Map(actionsWithUi.map((action) => [action.id, action]));
  const nodeMetricsMap = new Map();
  const nodeElementMap = new Map();
  const nodeAnchorMap = new Map();

  const appendLinkPath = (from, to, preview = false) => {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.classList.add('chatbot-canvas-link');
    if (preview) {
      path.classList.add('is-preview');
    }
    path.setAttribute('d', createBezierPath(from.x, from.y, to.x, to.y));
    svg.appendChild(path);
  };

  for (const [index, action] of actionsWithUi.entries()) {
    const node = document.createElement('article');
    node.className = `chatbot-canvas-node ${escapeHtml(action.type || 'reply')}${chatbotPointerDrag?.id === action.id ? ' is-dragging' : ''}`;
    node.dataset.nodeId = action.id;

    const x = Math.max(stagePadding + 180, Math.min(stageWidth - nodeWidth - stagePadding, Number(action.ui.x || 420)));
    const y = Math.max(stagePadding, Math.min(stageHeight - 120, Number(action.ui.y || 120)));
    action.ui.x = x;
    action.ui.y = y;
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;

    node.innerHTML = `
      <div class="chatbot-node-index">${index + 1}</div>
      <button
        type="button"
        class="chatbot-node-handle is-input"
        data-handle-role="input"
        data-node-id="${escapeHtml(action.id)}"
        title="Entrada do bloco"
      ></button>
      <button
        type="button"
        class="chatbot-node-handle is-output"
        data-handle-role="output"
        data-node-id="${escapeHtml(action.id)}"
        title="Arraste para conectar"
      ></button>
      <div class="chatbot-node-head">
        <h4 class="chatbot-node-title">${escapeHtml(normalizeNodeLabel(action))}</h4>
        <span class="chatbot-node-badge">etapa</span>
      </div>
      <div class="chatbot-node-body">${escapeHtml(getActionPreview(action))}</div>
    `;

    chatbotFlowDraftList.appendChild(node);
    nodeMetricsMap.set(action.id, {
      width: Number(node.offsetWidth || nodeWidth),
      height: Number(node.offsetHeight || 100)
    });
    nodeElementMap.set(action.id, node);
  }

  for (const action of actionsWithUi) {
    const nodeElement = nodeElementMap.get(action.id);
    const inputHandle = nodeElement?.querySelector('.chatbot-node-handle.is-input') || null;
    const outputHandle = nodeElement?.querySelector('.chatbot-node-handle.is-output') || null;

    nodeAnchorMap.set(action.id, {
      input: getStageAnchorFromElement(inputHandle, 'center', 'center'),
      output: getStageAnchorFromElement(outputHandle, 'center', 'center')
    });
  }

  const resolveNodeAnchor = (action, side = 'output') => {
    const measuredAnchor = nodeAnchorMap.get(action.id)?.[side] || null;
    if (measuredAnchor) return measuredAnchor;
    return getNodeAnchor(action, side, nodeMetricsMap.get(action.id));
  }

  const firstNodeAction = actionsWithUi[0] || null;
  if (firstNodeAction) {
    const firstInputAnchor = resolveNodeAnchor(firstNodeAction, 'input');
    const startPillHeight = Number(startPill.offsetHeight || 44);
    startPill.style.top = `${Math.max(stagePadding, firstInputAnchor.y - startPillHeight / 2)}px`;
    const measuredStartAnchor = getStageAnchorFromElement(startPill, 'right', 'center');
    startAnchor = {
      x: Number(measuredStartAnchor?.x ?? (stagePadding + 120)),
      y: Number(measuredStartAnchor?.y ?? firstInputAnchor.y)
    };
    appendLinkPath(startAnchor, firstInputAnchor);
  }

  for (const [index, action] of actionsWithUi.entries()) {
    const nextIds = resolveActionNextIds(actionsWithUi, actionMap, index);
    if (!nextIds.length) continue;

    for (const nextId of nextIds) {
      const nextAction = actionMap.get(nextId);
      if (!nextAction || nextAction.id === action.id) continue;

      appendLinkPath(
        resolveNodeAnchor(action, 'output'),
        resolveNodeAnchor(nextAction, 'input')
      );
    }
  }

  if (chatbotLinkDrag?.fromId) {
    const fromAction = actionMap.get(chatbotLinkDrag.fromId) || null;
    const previewTo = chatbotLinkDrag.pointer || null;
    if (fromAction && previewTo) {
      appendLinkPath(
        resolveNodeAnchor(fromAction, 'output'),
        previewTo,
        true
      );
    }
  }
}

function populateNodeModalFromAction(action) {
  if (!action) return;

  if (chatbotNodeLabelInput) chatbotNodeLabelInput.value = normalizeNodeLabel(action);
  if (chatbotNodeTriggersInput) chatbotNodeTriggersInput.value = (Array.isArray(action.triggers) ? action.triggers : []).join('\n');
  if (chatbotNodeReplyTextInput) chatbotNodeReplyTextInput.value = action.text || '';
  rebuildNodeNextActionOptions(action.id, Array.isArray(action.nextIds) ? action.nextIds : [action.nextId]);
}

function syncNodeModalTypeFields() {
  if (chatbotNodeNextActionField) chatbotNodeNextActionField.hidden = false;
}

function openNodeModal(mode, actionId = null) {
  if (!chatbotNodeModal) return;

  chatbotNodeModalMode = mode === 'edit' ? 'edit' : 'create';
  chatbotNodeEditId = actionId;

  if (chatbotNodeModalTitle) {
    chatbotNodeModalTitle.textContent = chatbotNodeModalMode === 'edit' ? 'Editar bloco' : 'Novo bloco';
  }

  if (chatbotNodeDeleteButton) {
    chatbotNodeDeleteButton.hidden = chatbotNodeModalMode !== 'edit';
  }

  const action = chatbotFlowDraftActions.find((item) => item.id === actionId);

  if (chatbotNodeModalMode === 'edit' && action) {
    populateNodeModalFromAction(action);
  } else {
    if (chatbotNodeLabelInput) chatbotNodeLabelInput.value = '';
    if (chatbotNodeTriggersInput) chatbotNodeTriggersInput.value = '';
    if (chatbotNodeReplyTextInput) chatbotNodeReplyTextInput.value = '';
    rebuildNodeNextActionOptions('', '');
  }

  syncNodeModalTypeFields();
  chatbotNodeModal.hidden = false;
}

function closeNodeModal() {
  if (!chatbotNodeModal) return;
  chatbotNodeModal.hidden = true;
  chatbotNodeEditId = null;
  chatbotNodeModalMode = 'create';
}

function buildActionFromNodeModal(baseAction = null) {
  const label = String(chatbotNodeLabelInput?.value || '').trim().slice(0, 60);
  const existingUi = baseAction?.ui || { x: 420, y: 120 };
  const selectedOptions = Array.from(chatbotNodeNextActionInput?.selectedOptions || []);
  const nextIds = [];
  const seen = new Set();
  for (const option of selectedOptions) {
    const candidate = String(option?.value || '').trim();
    if (!candidate) continue;
    if (candidate === baseAction?.id) continue;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    nextIds.push(candidate);
  }
  const nextId = nextIds[0] || '';

  return {
    id: baseAction?.id || createDraftAction('reply').id,
    type: 'reply',
    label: label || 'Bloco',
    triggers: parseTriggersInput(chatbotNodeTriggersInput?.value || ''),
    text: String(chatbotNodeReplyTextInput?.value || '').trim(),
    nextIds,
    nextId,
    ui: {
      x: Number(existingUi.x || 420),
      y: Number(existingUi.y || 120)
    }
  };
}

function renderChatbotConfig() {
  if (chatbotEnabledInput) chatbotEnabledInput.checked = Boolean(currentChatbotConfig.enabled);

  renderChatbotFlowSelect();
  renderChatbotFlowDraft();
  setChatbotLoadingState(false);
}

async function loadChatbotConfig() {
  if (!isAuthenticated) return;
  if (!selectedConnectionId) {
    clearChatbotUi();
    return;
  }

  if (chatbotDraftConnectionId !== selectedConnectionId) {
    chatbotDraftConnectionId = selectedConnectionId;
    clearFlowDraft();
  }

  try {
    setChatbotLoadingState(true);
    if (chatbotFlowMessage) chatbotFlowMessage.textContent = '';

    const payload = await fetchJson(`/api/connections/${encodeURIComponent(selectedConnectionId)}/chatbot`);
    currentChatbotConfig = payload.chatbot || { enabled: false, rules: [], flows: [] };
    const flows = Array.isArray(currentChatbotConfig.flows) ? currentChatbotConfig.flows : [];
    if (chatbotEditingFlowId && !flows.some((item) => item.id === chatbotEditingFlowId)) {
      chatbotEditingFlowId = null;
    }
    if (!chatbotEditingFlowId && flows.length) {
      const flowWithAnyTrigger = flows.find((flow) => (
        Array.isArray(flow.actions) &&
        flow.actions.some((action) => Array.isArray(action.triggers) && action.triggers.length)
      ));
      const latestFlow = [...flows].sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))[0];
      chatbotEditingFlowId = flowWithAnyTrigger?.id || latestFlow?.id || flows[0].id;
    }
    if (chatbotEditingFlowId) {
      const selected = flows.find((item) => item.id === chatbotEditingFlowId) || null;
      loadFlowIntoDraft(selected);
    } else {
      clearFlowDraft();
    }
    renderChatbotConfig();
  } catch (error) {
    if (error.status === 401) {
      await handleUnauthorized();
      return;
    }

    if (chatbotFlowMessage) chatbotFlowMessage.textContent = error.message || 'Falha ao carregar configuracoes do chatbot.';
    setChatbotLoadingState(false);
  }
}

async function updateChatbotEnabled(enabled) {
  if (!selectedConnectionId || !isAuthenticated) return;

  try {
    setChatbotLoadingState(true);

    const payload = await fetchJson(`/api/connections/${encodeURIComponent(selectedConnectionId)}/chatbot`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ enabled: Boolean(enabled) })
    });

    currentChatbotConfig = payload.chatbot || currentChatbotConfig;
    renderChatbotConfig();
  } catch (error) {
    if (error.status === 401) {
      await handleUnauthorized();
      return;
    }

    if (chatbotFlowMessage) chatbotFlowMessage.textContent = error.message || 'Falha ao atualizar status do chatbot.';
    setChatbotLoadingState(false);
  }
}

function mutateDraftActionValue(actionId, field, value) {
  chatbotFlowDraftActions = chatbotFlowDraftActions.map((action) => {
    if (action.id !== actionId) return action;
    return {
      ...action,
      [field]: value
    };
  });
}

function loadFlowIntoDraft(flow) {
  resetLinkDragState();
  if (!flow) {
    chatbotEditingFlowId = null;
    chatbotFlowDraftActions = [];
    renderChatbotFlowSelect();
    renderChatbotFlowDraft();
    return;
  }

  chatbotEditingFlowId = flow.id;

  chatbotFlowDraftActions = Array.isArray(flow.actions)
    ? flow.actions.map((action, index) => ensureActionUi({
      ...action,
      label: action.label || 'Bloco'
    }, index))
    : [];

  if (chatbotFlowDraftActions.length) {
    if (!chatbotFlowDraftActions[0].triggers.length && flow.triggerCommand) {
      chatbotFlowDraftActions[0].triggers = [String(flow.triggerCommand).trim()].filter(Boolean);
    }

    for (let index = 1; index < chatbotFlowDraftActions.length; index += 1) {
      const current = chatbotFlowDraftActions[index];
      const previous = chatbotFlowDraftActions[index - 1];
      if (current.triggers.length) continue;
      if (!previous?.text) continue;
      chatbotFlowDraftActions[index].triggers = [String(previous.text).trim()].filter(Boolean);
    }
  }

  renderChatbotFlowSelect();
  renderChatbotFlowDraft();
}

function clearFlowDraft() {
  chatbotFlowDraftActions = [];
  chatbotEditingFlowId = null;
  resetNodeDragState();
  resetLinkDragState();
  if (chatbotFlowMessage) chatbotFlowMessage.textContent = '';
  renderChatbotFlowSelect();
  renderChatbotFlowDraft();
}

async function createChatbotFlow() {
  if (!selectedConnectionId || !isAuthenticated) return;

  if (!chatbotFlowDraftActions.length) {
    if (chatbotFlowMessage) chatbotFlowMessage.textContent = 'Adicione ao menos uma acao no flow.';
    return;
  }

  const firstDraftTriggers = Array.isArray(chatbotFlowDraftActions[0]?.triggers)
    ? chatbotFlowDraftActions[0].triggers.filter((item) => String(item || '').trim())
    : [];
  if (!firstDraftTriggers.length) {
    if (chatbotFlowMessage) chatbotFlowMessage.textContent = 'Defina ao menos um gatilho no primeiro bloco.';
    return;
  }

  const editingFlow = (currentChatbotConfig.flows || []).find((item) => item.id === chatbotEditingFlowId) || null;
  const firstAction = chatbotFlowDraftActions[0];
  const rawName = String(editingFlow?.name || normalizeNodeLabel(firstAction) || '').trim();
  const name = rawName.slice(0, 80) || 'Fluxo por blocos';
  const triggerCommand = String(firstDraftTriggers[0] || '').trim();
  const matchMode = 'exact';
  const enabled = editingFlow ? editingFlow.enabled !== false : true;

  try {
    setChatbotLoadingState(true);
    if (chatbotFlowMessage) chatbotFlowMessage.textContent = 'Salvando flow...';
    const beforeFlowIds = new Set((currentChatbotConfig.flows || []).map((flow) => flow.id));
    const editingFlowId = chatbotEditingFlowId || null;
    const wasEditing = Boolean(editingFlowId);

    const preparedActions = chatbotFlowDraftActions.map((action, index) => {
      const enriched = ensureActionUi(action, index);
      return {
        ...enriched,
        label: normalizeNodeLabel(enriched)
      };
    });
    const actionIdSet = new Set(preparedActions.map((action) => action.id));
    const actionsWithContinuity = preparedActions.map((action, index, list) => {
      const parsedNextIds = Array.isArray(action.nextIds) ? action.nextIds : [action.nextId];
      const nextIds = [];
      const seen = new Set();
      for (const candidate of parsedNextIds) {
        const nextId = String(candidate || '').trim();
        if (!nextId) continue;
        if (nextId === action.id) continue;
        if (!actionIdSet.has(nextId)) continue;
        if (seen.has(nextId)) continue;
        seen.add(nextId);
        nextIds.push(nextId);
      }

      return {
        ...action,
        nextIds,
        nextId: nextIds[0] || ''
      };
    });

    const payloadBody = {
      name,
      triggerCommand,
      matchMode,
      enabled,
      actions: actionsWithContinuity
    };

    const targetUrl = editingFlowId
      ? `/api/connections/${encodeURIComponent(selectedConnectionId)}/chatbot/flows/${encodeURIComponent(editingFlowId)}`
      : `/api/connections/${encodeURIComponent(selectedConnectionId)}/chatbot/flows`;
    const method = editingFlowId ? 'PATCH' : 'POST';

    const payload = await fetchJson(targetUrl, {
      method,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payloadBody)
    });

    currentChatbotConfig = payload.chatbot || currentChatbotConfig;

    if (!editingFlowId) {
      const createdFlow = (currentChatbotConfig.flows || []).find((item) => !beforeFlowIds.has(item.id))
        || (currentChatbotConfig.flows || [])
          .filter((item) => String(item.triggerCommand || '').trim().toLowerCase() === triggerCommand.toLowerCase())
          .sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))[0];
      chatbotEditingFlowId = createdFlow?.id || chatbotEditingFlowId;
    } else {
      chatbotEditingFlowId = editingFlowId;
    }

    const selectedFlow = (currentChatbotConfig.flows || []).find((item) => item.id === chatbotEditingFlowId) || null;
    loadFlowIntoDraft(selectedFlow);
    renderChatbotConfig();
    if (chatbotFlowMessage) chatbotFlowMessage.textContent = wasEditing
      ? 'Flow atualizado com sucesso.'
      : 'Flow salvo com sucesso.';
  } catch (error) {
    if (error.status === 401) {
      await handleUnauthorized();
      return;
    }

    if (chatbotFlowMessage) chatbotFlowMessage.textContent = error.message || 'Falha ao salvar flow.';
    setChatbotLoadingState(false);
  }
}

async function toggleChatbotFlow(flowId, enabled) {
  if (!selectedConnectionId || !isAuthenticated || !flowId) return;

  try {
    setChatbotLoadingState(true);

    const payload = await fetchJson(
      `/api/connections/${encodeURIComponent(selectedConnectionId)}/chatbot/flows/${encodeURIComponent(flowId)}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ enabled: Boolean(enabled) })
      }
    );

    currentChatbotConfig = payload.chatbot || currentChatbotConfig;
    renderChatbotConfig();
  } catch (error) {
    if (error.status === 401) {
      await handleUnauthorized();
      return;
    }

    if (chatbotFlowMessage) chatbotFlowMessage.textContent = error.message || 'Falha ao atualizar flow.';
    setChatbotLoadingState(false);
  }
}

async function removeChatbotFlow(flowId) {
  if (!selectedConnectionId || !isAuthenticated || !flowId) return;

  try {
    setChatbotLoadingState(true);

    const payload = await fetchJson(
      `/api/connections/${encodeURIComponent(selectedConnectionId)}/chatbot/flows/${encodeURIComponent(flowId)}`,
      {
        method: 'DELETE'
      }
    );

    currentChatbotConfig = payload.chatbot || currentChatbotConfig;
    if (chatbotEditingFlowId === flowId) {
      const nextFlow = (currentChatbotConfig.flows || [])[0] || null;
      loadFlowIntoDraft(nextFlow);
    }
    renderChatbotConfig();
  } catch (error) {
    if (error.status === 401) {
      await handleUnauthorized();
      return;
    }

    if (chatbotFlowMessage) chatbotFlowMessage.textContent = error.message || 'Falha ao remover flow.';
    setChatbotLoadingState(false);
  }
}

function handleNodeModalSubmit() {
  const baseAction = chatbotFlowDraftActions.find((item) => item.id === chatbotNodeEditId) || null;
  const nextAction = buildActionFromNodeModal(baseAction);

  if (!nextAction.text) {
    if (chatbotFlowMessage) chatbotFlowMessage.textContent = 'Preencha o texto da resposta.';
    return;
  }

  if (chatbotNodeModalMode === 'edit' && baseAction) {
    chatbotFlowDraftActions = chatbotFlowDraftActions.map((item) => (item.id === baseAction.id ? nextAction : item));
  } else {
    const nextIndex = chatbotFlowDraftActions.length;
    nextAction.ui = {
      x: 420 + nextIndex * 290,
      y: 120 + (nextIndex % 2) * 80
    };
    chatbotFlowDraftActions.push(nextAction);
  }

  if (
    !Array.isArray(nextAction.triggers) ||
    !nextAction.triggers.length
  ) {
    const previous = chatbotFlowDraftActions.find((item) => {
      const nextIds = Array.isArray(item.nextIds) ? item.nextIds : [item.nextId];
      return nextIds.map((candidate) => String(candidate || '').trim()).includes(nextAction.id);
    });
    if (previous?.text) {
      chatbotFlowDraftActions = chatbotFlowDraftActions.map((item) => (
        item.id === nextAction.id
          ? {
            ...item,
            triggers: [String(previous.text).trim()].filter(Boolean)
          }
          : item
      ));
    }
  }

  closeNodeModal();
  renderChatbotFlowDraft();
}

function handleNodeDeleteFromModal() {
  if (!chatbotNodeEditId) return;
  const removedId = chatbotNodeEditId;
  chatbotFlowDraftActions = chatbotFlowDraftActions
    .filter((item) => item.id !== removedId)
    .map((item) => {
      const nextIds = Array.isArray(item.nextIds) ? item.nextIds : [item.nextId];
      const filteredNextIds = nextIds
        .map((candidate) => String(candidate || '').trim())
        .filter((candidate) => candidate && candidate !== removedId);
      return {
        ...item,
        nextIds: filteredNextIds,
        nextId: filteredNextIds[0] || ''
      };
    });
  closeNodeModal();
  renderChatbotFlowDraft();
}

function beginLinkDrag(event, actionId) {
  if (!chatbotFlowDraftList) return;
  const sourceAction = chatbotFlowDraftActions.find((item) => item.id === actionId) || null;
  if (!sourceAction) return;

  event.preventDefault();
  event.stopPropagation();

  chatbotLinkDrag = {
    fromId: actionId,
    pointer: getStagePointFromClient(event.clientX, event.clientY)
  };
  renderChatbotFlowDraft();

  const onPointerMove = (moveEvent) => {
    if (!chatbotLinkDrag || chatbotLinkDrag.fromId !== actionId) return;
    chatbotLinkDrag.pointer = getStagePointFromClient(moveEvent.clientX, moveEvent.clientY);
    renderChatbotFlowDraft();
  };

  const onPointerUp = (upEvent) => {
    const targetElement = document.elementFromPoint(upEvent.clientX, upEvent.clientY);
    const inputHandle = targetElement?.closest?.('.chatbot-node-handle.is-input') || null;
    const targetId = String(inputHandle?.dataset?.nodeId || '').trim();

    if (targetId && targetId !== actionId) {
      chatbotFlowDraftActions = chatbotFlowDraftActions.map((item) => (
        item.id === actionId
          ? (() => {
            const currentNextIds = (Array.isArray(item.nextIds) ? item.nextIds : [item.nextId])
              .map((candidate) => String(candidate || '').trim())
              .filter(Boolean);
            const mergedNextIds = Array.from(new Set([...currentNextIds, targetId]));
            return {
              ...item,
              nextIds: mergedNextIds,
              nextId: mergedNextIds[0] || ''
            };
          })()
          : item
      ));
      if (chatbotFlowMessage) chatbotFlowMessage.textContent = 'Ligacao adicionada. Clique em Salvar flow.';
    } else if (upEvent.altKey) {
      chatbotFlowDraftActions = chatbotFlowDraftActions.map((item) => (
        item.id === actionId
          ? {
            ...item,
            nextIds: [],
            nextId: ''
          }
          : item
      ));
      if (chatbotFlowMessage) chatbotFlowMessage.textContent = 'Ligacoes removidas. Clique em Salvar flow.';
    }

    resetLinkDragState();
    renderChatbotFlowDraft();
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
  };

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
}

function beginNodeDrag(event, nodeElement, actionId) {
  if (!chatbotFlowDraftList) return;
  if (event.button !== 0) return;

  const action = chatbotFlowDraftActions.find((item) => item.id === actionId);
  if (!action) return;

  const stageSize = getFlowStageSize();
  const startX = Number(action.ui?.x || 0);
  const startY = Number(action.ui?.y || 0);

  chatbotPointerDrag = {
    id: actionId,
    startClientX: event.clientX,
    startClientY: event.clientY,
    startX,
    startY,
    moved: false
  };

  nodeElement.classList.add('is-dragging');

  const onPointerMove = (moveEvent) => {
    if (!chatbotPointerDrag || chatbotPointerDrag.id !== actionId) return;

    const dx = moveEvent.clientX - chatbotPointerDrag.startClientX;
    const dy = moveEvent.clientY - chatbotPointerDrag.startClientY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
      chatbotPointerDrag.moved = true;
    }

    const minX = 220;
    const maxX = Math.max(minX, stageSize.width - 320);
    const minY = 20;
    const maxY = Math.max(minY, stageSize.height - 130);

    const nextX = Math.max(minX, Math.min(maxX, chatbotPointerDrag.startX + dx));
    const nextY = Math.max(minY, Math.min(maxY, chatbotPointerDrag.startY + dy));

    mutateDraftActionValue(actionId, 'ui', {
      x: nextX,
      y: nextY
    });

    nodeElement.style.left = `${nextX}px`;
    nodeElement.style.top = `${nextY}px`;
  };

  const onPointerUp = () => {
    const wasMoved = Boolean(chatbotPointerDrag?.moved);
    resetNodeDragState();
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);

    if (!wasMoved) {
      openNodeModal('edit', actionId);
      return;
    }

    renderChatbotFlowDraft();
  };

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
}

async function syncAuthState() {
  try {
    const payload = await fetchJson('/api/auth/me');
    isAuthenticated = Boolean(payload.authenticated);
    authUser = payload.user || null;
  } catch (_error) {
    isAuthenticated = false;
    authUser = null;
  }

  updateLoginButton();
  updateChatScrollLock();
}

async function loadConnections() {
  if (!isAuthenticated) return;

  const payload = await fetchJson('/api/connections');
  connections = payload.connections || [];

  for (const connection of connections) {
    if (connection.state) {
      connectionStates.set(connection.id, connection.state);
    }
  }

  ensureSelectedConnection();
  renderConnectionSelect();
  renderConnectionCards();
  renderSelectedStatus();

  if (currentView === 'chat' && selectedConnectionId) {
    await loadChats();
    return;
  }

  if (currentView === 'chatbot' && selectedConnectionId) {
    await loadChatbotConfig();
  }
}

async function loadChats() {
  if (!selectedConnectionId || !isAuthenticated) {
    currentChats = [];
    selectedJid = null;
    chatTitle.textContent = 'Selecione uma conexao';
    chatSubtitle.textContent = 'Escolha um numero para carregar conversas.';
    renderChatList();
    renderMessages([]);
    return;
  }

  const payload = await fetchJson(`/api/connections/${encodeURIComponent(selectedConnectionId)}/chats`);
  currentChats = payload.chats || [];

  if (selectedJid && !currentChats.some((chat) => chat.jid === selectedJid)) {
    selectedJid = null;
  }

  if (!selectedJid && currentChats.length) {
    selectedJid = currentChats[0].jid;
  }

  renderChatList();

  if (selectedJid) {
    await loadMessages(selectedJid);
  } else {
    chatTitle.textContent = 'Sem conversa selecionada';
    chatSubtitle.textContent = 'As mensagens aparecerao aqui.';
    renderMessages([]);
  }
}

async function loadMessages(jid) {
  if (!selectedConnectionId || !isAuthenticated) return;

  const payload = await fetchJson(
    `/api/connections/${encodeURIComponent(selectedConnectionId)}/chats/${encodeURIComponent(jid)}/messages`
  );

  const chat = payload.chat;
  chatTitle.textContent = formatContact(chat);
  chatSubtitle.textContent = `${chat.totalMessages} mensagem(ns) | ultima: ${formatDateTime(chat.lastMessageAt)}`;
  renderMessages(payload.messages || []);
}

function openQrPanelForConnection(connectionId, token) {
  const connection = getConnectionById(connectionId);
  qrConnectionId = connectionId;

  qrTitle.textContent = `QR Code - ${formatConnectionLabel(connection)}`;
  qrPanel.hidden = false;
  qrImage.hidden = true;
  qrImage.src = `/api/connections/${encodeURIComponent(connectionId)}/qr?token=${encodeURIComponent(token || Date.now())}&refresh=${Date.now()}`;
}

function closeQrPanel() {
  qrPanel.hidden = true;
  qrImage.hidden = true;
  qrImage.removeAttribute('src');
  qrConnectionId = null;
  if (qrRetryTimer) {
    clearTimeout(qrRetryTimer);
    qrRetryTimer = null;
  }
}

async function requestReconnect(connectionId) {
  if (!connectionId || !isAuthenticated) return;

  try {
    setActionButtonsDisabled(true);
    statusText.textContent = 'Reconectando conexao selecionada...';

    await fetchJson(`/api/connections/${encodeURIComponent(connectionId)}/reconnect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: '{}'
    });
  } catch (error) {
    if (error.status === 401) {
      await handleUnauthorized();
      return;
    }
    statusText.textContent = error.message || 'Falha ao reconectar.';
    console.error(error);
  } finally {
    setActionButtonsDisabled(false);
  }
}

async function requestNewLogin(connectionId) {
  if (!connectionId || !isAuthenticated) return;

  try {
    setActionButtonsDisabled(true);
    statusText.textContent = 'Limpando sessao e gerando novo QR...';

    const result = await fetchJson(`/api/connections/${encodeURIComponent(connectionId)}/new-login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: '{}'
    });

    openQrPanelForConnection(connectionId, result?.qrToken || Date.now());
  } catch (error) {
    if (error.status === 401) {
      await handleUnauthorized();
      return;
    }
    statusText.textContent = error.message || 'Falha ao gerar novo QR.';
    console.error(error);
  } finally {
    setActionButtonsDisabled(false);
  }
}

function scheduleRefresh(connectionId, targetJid) {
  if (!isAuthenticated) return;

  if (refreshTimer) {
    clearTimeout(refreshTimer);
  }

  refreshTimer = setTimeout(async () => {
    refreshTimer = null;

    try {
      await loadConnections();

      if (currentView === 'chat' && selectedConnectionId === connectionId) {
        await loadChats();

        if (selectedJid && targetJid && selectedJid === targetJid) {
          await loadMessages(selectedJid);
        }
      }
    } catch (error) {
      if (error.status === 401) {
        await handleUnauthorized();
        return;
      }
      console.error(error);
    }
  }, 220);
}

function connectSocket() {
  if (!isAuthenticated || socket) return;

  socket = io();

  socket.on('connect_error', async (error) => {
    if (String(error?.message || '').toLowerCase().includes('unauthorized')) {
      await handleUnauthorized();
    }
  });

  socket.on('connections:list', (list) => {
    if (!isAuthenticated) return;
    if (!Array.isArray(list)) return;

    connections = list;
    for (const item of connections) {
      if (item.state) {
        connectionStates.set(item.id, item.state);
      }
    }

    ensureSelectedConnection();
    renderConnectionSelect();
    renderConnectionCards();
    renderSelectedStatus();
  });

  socket.on('connection:state', ({ connectionId, state }) => {
    if (!isAuthenticated) return;
    if (!connectionId || !state) return;

    connectionStates.set(connectionId, state);

    const connection = getConnectionById(connectionId);
    if (connection) {
      connection.state = state;
    }

    renderConnectionSelect();
    renderConnectionCards();
    renderSelectedStatus();

    if (qrConnectionId === connectionId && state.hasQr) {
      openQrPanelForConnection(connectionId, state.qrToken || Date.now());
    }

    if (qrConnectionId === connectionId && state.connection === 'open') {
      closeQrPanel();
    }
  });

  socket.on('backup:chat-list', (payload) => {
    if (!isAuthenticated) return;
    if (!payload || payload.connectionId !== selectedConnectionId) return;
    if (currentView !== 'chat') return;

    currentChats = Array.isArray(payload.chats) ? payload.chats : [];

    if (selectedJid && !currentChats.some((chat) => chat.jid === selectedJid)) {
      selectedJid = null;
    }
    if (!selectedJid && currentChats.length) {
      selectedJid = currentChats[0].jid;
    }

    renderChatList();

    if (selectedJid) {
      loadMessages(selectedJid).catch((error) => {
        console.error(error);
      });
    } else {
      renderMessages([]);
    }
  });

  socket.on('backup:new-message', (payload) => {
    scheduleRefresh(payload?.connectionId, payload?.jid);
  });

  socket.on('backup:message-edited', (payload) => {
    scheduleRefresh(payload?.connectionId, payload?.jid);
  });

  socket.on('backup:message-deleted', (payload) => {
    scheduleRefresh(payload?.connectionId, payload?.jid);
  });
}

function disconnectSocket() {
  if (!socket) return;
  socket.removeAllListeners();
  socket.disconnect();
  socket = null;
}

async function handleUnauthorized() {
  isAuthenticated = false;
  authUser = null;
  disconnectSocket();
  closeQrPanel();
  clearUiForLogout();
  renderSelectedStatus();
  updateLoginButton();
  updateChatScrollLock();
  openAuthPanel('Sessao expirada. Faca login novamente.');
}

async function login(username, password) {
  await fetchJson('/api/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ username, password })
  });

  await syncAuthState();

  if (!isAuthenticated) {
    throw new Error('Falha ao autenticar.');
  }

  closeAuthPanel();
  connectSocket();
  await loadConnections();
  renderSelectedStatus();
}

async function logout() {
  try {
    await fetchJson('/api/auth/logout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: '{}'
    });
  } catch (_error) {
    // Ignora erro de rede para permitir limpar sessao local.
  }

  isAuthenticated = false;
  authUser = null;
  updateLoginButton();
  updateChatScrollLock();
  disconnectSocket();
  closeQrPanel();
  clearUiForLogout();
  renderSelectedStatus();
  openAuthPanel('Sessao encerrada.');
}

connectionSelect.addEventListener('change', async () => {
  if (!isAuthenticated) return;

  selectedConnectionId = connectionSelect.value || null;
  localStorage.setItem('zap:selectedConnection', selectedConnectionId || '');

  selectedJid = null;
  renderConnectionCards();
  renderSelectedStatus();

  if (currentView === 'chat') {
    await loadChats();
    return;
  }

  if (currentView === 'chatbot') {
    await loadChatbotConfig();
  }
});

chatList.addEventListener('click', (event) => {
  if (!isAuthenticated) return;

  const button = event.target.closest('button.chat-item');
  if (!button) return;

  const jid = button.dataset.jid;
  if (!jid || selectedJid === jid) return;

  selectedJid = jid;
  renderChatList();
  loadMessages(jid).catch((error) => {
    console.error(error);
  });
});

connectionCards.addEventListener('click', (event) => {
  if (!isAuthenticated) return;

  const button = event.target.closest('button[data-action]');
  if (!button) return;

  const action = button.dataset.action;
  const connectionId = button.dataset.id;
  if (!connectionId) return;

  if (action === 'use-chat') {
    selectedConnectionId = connectionId;
    localStorage.setItem('zap:selectedConnection', selectedConnectionId);
    renderConnectionSelect();
    renderConnectionCards();
    renderSelectedStatus();
    switchView('chat');
    return;
  }

  if (action === 'new-qr') {
    requestNewLogin(connectionId).catch((error) => {
      console.error(error);
    });
    return;
  }

  if (action === 'open-qr') {
    openQrPanelForConnection(connectionId, Date.now());
    return;
  }

  if (action === 'reconnect') {
    requestReconnect(connectionId).catch((error) => {
      console.error(error);
    });
  }
});

if (reconnectButton) {
  reconnectButton.addEventListener('click', () => {
    requestReconnect(selectedConnectionId).catch((error) => {
      console.error(error);
    });
  });
}

if (connectionQrButton) {
  connectionQrButton.addEventListener('click', () => {
    requestNewLogin(selectedConnectionId).catch((error) => {
      console.error(error);
    });
  });
}

if (qrConnectButton) {
  qrConnectButton.addEventListener('click', () => {
    requestNewLogin(qrConnectionId || selectedConnectionId).catch((error) => {
      console.error(error);
    });
  });
}

if (qrCloseButton) {
  qrCloseButton.addEventListener('click', closeQrPanel);
}

if (loginButton) {
  loginButton.addEventListener('click', () => {
    if (isAuthenticated) {
      logout().catch((error) => {
        console.error(error);
      });
      return;
    }

    openAuthPanel('');
  });
}

if (authForm) {
  authForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const username = String(authUserInput.value || '').trim();
    const password = String(authPassInput.value || '');

    if (!username || !password) {
      authMessage.textContent = 'Informe usuario e senha.';
      return;
    }

    try {
      setActionButtonsDisabled(true);
      authMessage.textContent = 'Autenticando...';
      await login(username, password);
      authPassInput.value = '';
      authMessage.textContent = '';
    } catch (error) {
      authMessage.textContent = error.message || 'Falha ao autenticar.';
      console.error(error);
    } finally {
      setActionButtonsDisabled(false);
    }
  });
}

qrImage.addEventListener('load', () => {
  qrImage.hidden = false;
});

qrImage.addEventListener('error', () => {
  qrImage.hidden = true;

  if (!qrConnectionId) return;
  const state = getConnectionState(qrConnectionId);
  if (!state?.hasQr) return;

  if (qrRetryTimer) {
    clearTimeout(qrRetryTimer);
  }

  qrRetryTimer = setTimeout(() => {
    qrImage.src = `/api/connections/${encodeURIComponent(qrConnectionId)}/qr?token=${encodeURIComponent(Date.now())}`;
  }, 1200);
});

if (navConnections) {
  navConnections.addEventListener('click', () => {
    switchView('connections');
  });
}

if (navChat) {
  navChat.addEventListener('click', () => {
    switchView('chat');
  });
}

if (navChatbot) {
  navChatbot.addEventListener('click', () => {
    switchView('chatbot');
  });
}

if (chatbotEnabledInput) {
  chatbotEnabledInput.addEventListener('change', () => {
    updateChatbotEnabled(chatbotEnabledInput.checked).catch((error) => {
      console.error(error);
    });
  });
}

if (chatbotSaveFlowButton) {
  chatbotSaveFlowButton.addEventListener('click', () => {
    createChatbotFlow().catch((error) => {
      console.error(error);
    });
  });
}

if (chatbotClearFlowDraftButton) {
  chatbotClearFlowDraftButton.addEventListener('click', () => {
    clearFlowDraft();
  });
}

if (chatbotDeleteFlowButton) {
  chatbotDeleteFlowButton.addEventListener('click', () => {
    if (!chatbotEditingFlowId) return;
    removeChatbotFlow(chatbotEditingFlowId).catch((error) => {
      console.error(error);
    });
  });
}

if (chatbotFlowFab) {
  chatbotFlowFab.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleFlowPicker();
  });
}

if (chatbotFlowPickerList) {
  chatbotFlowPickerList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-flow-id]');
    if (!button) return;

    const flowId = String(button.dataset.flowId || '').trim();
    if (!flowId) return;

    const flow = (currentChatbotConfig.flows || []).find((item) => item.id === flowId) || null;
    if (!flow) return;

    loadFlowIntoDraft(flow);
    setFlowPickerOpen(false);
  });
}

if (chatbotFlowPicker) {
  chatbotFlowPicker.addEventListener('click', (event) => {
    event.stopPropagation();
  });
}

window.addEventListener('click', () => {
  if (chatbotFlowPickerOpen) {
    setFlowPickerOpen(false);
  }
});

if (chatbotNodeFab) {
  chatbotNodeFab.addEventListener('click', () => {
    openNodeModal('create');
  });
}

if (chatbotNodeCancelButton) {
  chatbotNodeCancelButton.addEventListener('click', () => {
    closeNodeModal();
  });
}

if (chatbotNodeDeleteButton) {
  chatbotNodeDeleteButton.addEventListener('click', () => {
    handleNodeDeleteFromModal();
  });
}

if (chatbotNodeForm) {
  chatbotNodeForm.addEventListener('submit', (event) => {
    event.preventDefault();
    handleNodeModalSubmit();
  });
}

if (chatbotNodeModal) {
  chatbotNodeModal.addEventListener('click', (event) => {
    if (event.target === chatbotNodeModal) {
      closeNodeModal();
    }
  });
}

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && chatbotNodeModal && !chatbotNodeModal.hidden) {
    closeNodeModal();
  }
});

if (chatbotFlowDraftList) {
  chatbotFlowDraftList.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('.chatbot-node-handle');
    if (handle) {
      const actionId = String(handle.dataset.nodeId || '').trim();
      const handleRole = String(handle.dataset.handleRole || '').trim();
      if (actionId && handleRole === 'output') {
        beginLinkDrag(event, actionId);
      }
      return;
    }

    const node = event.target.closest('.chatbot-canvas-node');
    if (!node) return;

    const actionId = String(node.dataset.nodeId || '');
    if (!actionId) return;

    beginNodeDrag(event, node, actionId);
  });
}

if (connectionForm) {
  connectionForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    if (!isAuthenticated) {
      openAuthPanel('Faca login para cadastrar conexoes.');
      return;
    }

    const name = String(connectionNameInput.value || '').trim();
    const phone = String(connectionPhoneInput.value || '').trim();

    if (!name && !phone) {
      statusText.textContent = 'Informe nome ou numero para cadastrar.';
      return;
    }

    try {
      setActionButtonsDisabled(true);

      const payload = await fetchJson('/api/connections', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name, phone })
      });

      connectionNameInput.value = '';
      connectionPhoneInput.value = '';

      await loadConnections();

      if (payload?.connection?.id) {
        selectedConnectionId = payload.connection.id;
        localStorage.setItem('zap:selectedConnection', selectedConnectionId);
        renderConnectionSelect();
        renderConnectionCards();
        renderSelectedStatus();
      }
    } catch (error) {
      if (error.status === 401) {
        await handleUnauthorized();
        return;
      }
      statusText.textContent = error.message || 'Falha ao cadastrar conexao.';
      console.error(error);
    } finally {
      setActionButtonsDisabled(false);
    }
  });
}

async function initialize() {
  await syncAuthState();
  renderSelectedStatus();
  updateLoginButton();
  switchView('connections');

  if (!isAuthenticated) {
    openAuthPanel('Faca login para continuar.');
    return;
  }

  closeAuthPanel();
  connectSocket();
  await loadConnections();
}

initialize().catch((error) => {
  console.error(error);
  messageList.innerHTML = '<p class="placeholder">Falha ao inicializar o painel.</p>';
});
