import { wsService } from './websocketService';
import type { ServerResponse } from './websocketService';
import type {
    ChatEvent,
    Conversation,
    ConversationMember,
    ConversationSummary,
    ForwardTarget,
    SendMessageOptions,
    SharedFile,
    SharedPhoto,
    UserMessage,
} from '../types';
import { parseDateTime } from '../utils/helpers';
import { showChat } from '../utils/hiddenChats';
import { decodeMessagePayload, encodeMessagePayload } from '../utils/messageCodec';

const ROOM_TYPE = 1;
const MESSAGE_PAGE_SIZE = 50;
const REQUEST_TIMEOUT_MS = 10000;
const SESSION_WAIT_MS = 5000;
const SEND_CONFIRM_WINDOW_MS = 10000;
const MAX_PRESENCE_CHECKS = 30;
const DEFAULT_ROOM_PREVIEW = 'Phòng chat nhóm';
const PREFS_STORAGE_PREFIX = 'chat-app.rooms.';
const ROOM_MESSAGES_CACHE = new Map<string, UserMessage[]>();

const GENERIC_ERROR = 'Có lỗi xảy ra. Vui lòng thử lại.';
const TIMEOUT_ERROR = 'Yêu cầu quá thời gian chờ. Vui lòng thử lại.';
const DISCONNECTED_ERROR = 'Mất kết nối tới máy chủ. Vui lòng thử lại.';
const ERROR_MESSAGES: Record<string, string> = {
    'Room not found or You not in room': 'Không tìm thấy phòng hoặc bạn chưa tham gia phòng này.',
    'You are not in this room!': 'Bạn chưa tham gia phòng này nên không thể gửi tin nhắn.',
    'Room Exist or Error': 'Tên phòng đã tồn tại hoặc không hợp lệ.',
    'Room not found': 'Không tìm thấy phòng chat có tên này.',
    'Room not found, or you are not a member (or you are the room owner)':
        'Không thể rời phòng. Chủ phòng không thể tự rời phòng.',
};

interface RawUserListItem {
    name: string;
    type: number;
    actionTime?: string;
}

interface RawRoomMember {
    id?: number | string;
    name?: string;
    username?: string;
}

interface RawRoomMessage {
    id?: number;
    name: string;
    to?: string;
    mes: string;
    createAt?: string;
    type?: number;
}

interface RawRoomData {
    userList?: RawRoomMember[] | RawRoomMember | string[] | null;
    name?: string;
    user?: RawRoomMember[] | RawRoomMember | string[] | null;
    users?: RawRoomMember[] | RawRoomMember | string[] | null;
    members?: RawRoomMember[] | RawRoomMember | string[] | null;
    chatData?: RawRoomMessage[] | null;
    chatMess?: RawRoomMessage[] | null;
}

const getRoomMessages = (room: RawRoomData): RawRoomMessage[] =>
    room.chatData ?? room.chatMess ?? [];

interface RoomPrefs {
    mutedIds: string[];
    archivedIds: string[];
    unread: Record<string, number>;
    directUnread: Record<string, number>;
}

interface PendingSend {
    roomId: string;
    messageId: string;
    text: string;
    expiresAt: number;
}

const getUsername = (): string => wsService.getSession()?.username ?? '';

const getRoomCacheKey = (roomId: string): string => `${getUsername().toLowerCase()}:${roomId}`;

const mergeRoomMessages = (
    roomId: string,
    messages: UserMessage[],
): UserMessage[] => {
    const key = getRoomCacheKey(roomId);
    const merged = new Map((ROOM_MESSAGES_CACHE.get(key) ?? []).map((message) => [message.id, message]));
    messages.forEach((message) => merged.set(message.id, message));
    const result = [...merged.values()].sort(
        (first, second) =>
            parseDateTime(first.sentAt).getTime() - parseDateTime(second.sentAt).getTime(),
    );
    ROOM_MESSAGES_CACHE.set(key, result);
    return result;
};

const removeCachedRoomMessage = (roomId: string, messageId: string): void => {
    const key = getRoomCacheKey(roomId);
    ROOM_MESSAGES_CACHE.set(
        key,
        (ROOM_MESSAGES_CACHE.get(key) ?? []).filter((message) => message.id !== messageId),
    );
};

const toErrorMessage = (serverMessage?: string): string =>
    (serverMessage && ERROR_MESSAGES[serverMessage]) || GENERIC_ERROR;

const isSessionSuccess = (response: ServerResponse): boolean =>
    (response.event === 'LOGIN' || response.event === 'RE_LOGIN') && response.status === 'success';

let sessionConfirmed = false;

const confirmSessionOnLogin = (response: ServerResponse): void => {
    if (isSessionSuccess(response)) {
        sessionConfirmed = true;
        emitUnread(readPrefs());
    }
};

let removeAuthListener = wsService.addListener(confirmSessionOnLogin);

export const markSessionStale = (): void => {
    sessionConfirmed = false;
};

export const resetChatSession = (): void => {
    sessionConfirmed = false;
    activeRoomId = null;
    activeDirectPartner = null;
    removeAuthListener();
    removeAuthListener = wsService.addListener(confirmSessionOnLogin);
    emitUnread(readPrefs());
};

const waitForSession = (): Promise<void> => {
    if (sessionConfirmed) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const finish = (error?: Error) => {
            clearTimeout(timer);
            removeListener();
            if (error) reject(error);
            else resolve();
        };
        const removeListener = wsService.addListener((response) => {
            if (isSessionSuccess(response)) finish();
        });
        const timer = setTimeout(
            () => finish(new Error('Không thể xác thực phiên. Vui lòng đăng nhập lại.')),
            SESSION_WAIT_MS,
        );
    });
};

const waitForResponse = (event: string, send: () => void): Promise<ServerResponse> =>
    new Promise((resolve, reject) => {
        const handler = (response: ServerResponse) => {
            if (response.event !== event) return;
            clearTimeout(timer);
            removeListener();
            if (response.status === 'error') reject(new Error(toErrorMessage(response.mes)));
            else resolve(response);
        };
        const removeListener = wsService.addListener(handler);
        const timer = setTimeout(() => {
            removeListener();
            reject(new Error(TIMEOUT_ERROR));
        }, REQUEST_TIMEOUT_MS);
        wsService.onOpen(send);
        wsService.connect();
    });

const requestQueues = new Map<string, Promise<unknown>>();

const request = (event: string, payload: Record<string, unknown> = {}): Promise<ServerResponse> => {
    const previous = requestQueues.get(event) ?? Promise.resolve();
    const run = previous
        .catch(() => undefined)
        .then(waitForSession)
        .then(() => waitForResponse(event, () => wsService.sendMessage(event, payload)));
    requestQueues.set(event, run.catch(() => undefined));
    return run;
};

const prefsKey = (): string => `${PREFS_STORAGE_PREFIX}${getUsername() || 'guest'}`;

const readPrefs = (): RoomPrefs => {
    const empty: RoomPrefs = { mutedIds: [], archivedIds: [], unread: {}, directUnread: {} };
    try {
        const stored = window.localStorage.getItem(prefsKey());
        if (!stored) return empty;
        const parsed = JSON.parse(stored) as Partial<RoomPrefs>;
        return {
            mutedIds: Array.isArray(parsed.mutedIds) ? parsed.mutedIds : [],
            archivedIds: Array.isArray(parsed.archivedIds) ? parsed.archivedIds : [],
            unread: parsed.unread && typeof parsed.unread === 'object' ? parsed.unread : {},
            directUnread: parsed.directUnread && typeof parsed.directUnread === 'object' ? parsed.directUnread : {},
        };
    } catch {
        return empty;
    }
};

const writePrefs = (prefs: RoomPrefs): void => {
    window.localStorage.setItem(prefsKey(), JSON.stringify(prefs));
};

const sumMap = (record: Record<string, number>): number =>
    Object.values(record).reduce((total, count) => total + count, 0);

const getUnreadBreakdown = (prefs: RoomPrefs = readPrefs()) => {
    const groupTotal = sumMap(prefs.unread);
    const directTotal = sumMap(prefs.directUnread);
    return {
        total: groupTotal + directTotal,
        groupTotal,
        directTotal,
    };
};

const emitUnread = (prefs: RoomPrefs): void => {
    emit({ type: 'unread', ...getUnreadBreakdown(prefs) });
};

let localMessageCounter = 0;

const toUserMessage = (raw: RawRoomMessage): UserMessage => {
    const decoded = decodeMessagePayload(raw.mes);
    return {
        id: raw.id === undefined ? `local-${Date.now()}-${(localMessageCounter += 1)}` : String(raw.id),
        senderId: raw.name,
        text: decoded.text,
        sentAt: raw.createAt ?? new Date().toISOString(),
        replyTo: decoded.replyTo,
        forwardedFrom: decoded.forwardedFrom,
        imageUrl: decoded.imageUrl,
        attachment: decoded.attachment,
    };
};

const byTimeAscending = (first: UserMessage, second: UserMessage): number =>
    parseDateTime(first.sentAt).getTime() - parseDateTime(second.sentAt).getTime();

const toMessages = (rawMessages: RawRoomMessage[] | null | undefined = []): UserMessage[] =>
    (Array.isArray(rawMessages) ? rawMessages : []).map(toUserMessage).sort(byTimeAscending);

const getMemberName = (member: RawRoomMember | string): string => {
    if (!member) return '';
    if (typeof member === 'string') return member.trim();
    return (member.name ?? member.username ?? '').trim();
};

const normalizeMembers = (
    rawMembers: RawRoomMember[] | RawRoomMember | string[] | null | undefined,
): RawRoomMember[] =>
    Array.isArray(rawMembers)
        ? rawMembers
            .filter((member): member is RawRoomMember | string => member !== null && member !== undefined)
            .map((member) =>
                typeof member === 'string'
                    ? { name: member }
                    : member,
            )
        : rawMembers
            ? typeof rawMembers === 'string'
                ? [{ name: rawMembers }]
                : [rawMembers]
            : [];

const toMembers = (
    rawMembers: RawRoomMember[] | RawRoomMember | string[] | null | undefined,
    chatMessages: RawRoomMessage[] | null | undefined = [],
): ConversationMember[] => {
    const names = new Map<string, string>();
    normalizeMembers(rawMembers).forEach((member) => {
        const name = getMemberName(member);
        if (name) names.set(name.toLowerCase(), name);
    });
    (Array.isArray(chatMessages) ? chatMessages : []).forEach((message) => {
        const name = message.name?.trim();
        if (name) names.set(name.toLowerCase(), name);
    });
    if (names.size === 0) {
        const username = getUsername();
        if (username) names.set(username.toLowerCase(), username);
    }

    return [...names.values()].map((name, index) => ({
        id: name,
        name,
        role: index === 0 ? 'admin' : 'member',
        online: false,
    }));
};

const toSummary = (raw: RawUserListItem, prefs: RoomPrefs): ConversationSummary => ({
    id: raw.name,
    type: 'group',
    name: raw.name,
    online: false,
    lastMessagePreview: DEFAULT_ROOM_PREVIEW,
    lastMessageAt: raw.actionTime ?? '',
    unreadCount: prefs.unread[raw.name] ?? 0,
    archived: prefs.archivedIds.includes(raw.name),
});

export const getConversationSummaries = async (): Promise<ConversationSummary[]> => {
    const response = await request('GET_USER_LIST');
    const items = Array.isArray(response.data) ? (response.data as RawUserListItem[]) : [];
    const prefs = readPrefs();
    return items
        .filter((item) => item.type === ROOM_TYPE)
        .map((item) => toSummary(item, prefs))
        .sort((first, second) => parseDateTime(second.lastMessageAt).getTime() - parseDateTime(first.lastMessageAt).getTime());
};

export const getForwardTargets = async (): Promise<ForwardTarget[]> => {
    const response = await request('GET_USER_LIST');
    const items = Array.isArray(response.data) ? (response.data as RawUserListItem[]) : [];
    const seen = new Set<string>();
    return [...items]
        .sort((first, second) => parseDateTime(second.actionTime ?? '').getTime() - parseDateTime(first.actionTime ?? '').getTime())
        .filter((item) => {
            if (!item.name) return false;
            const key = `${item.type}:${item.name.toLowerCase()}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .map((item) => ({
            id: item.name,
            name: item.name,
            type: item.type === ROOM_TYPE ? 'group' : 'direct',
        }));
};

export const checkUserExists = async (username: string): Promise<boolean> => {
    const response = await request('CHECK_USER_EXIST', { user: username.trim() });
    return Boolean((response.data as { status?: boolean } | undefined)?.status);
};

const extractSharedPhotos = (messages: UserMessage[]): SharedPhoto[] =>
    messages
        .filter((msg) => Boolean(msg.imageUrl))
        .map((msg) => ({ id: msg.id, url: msg.imageUrl!, alt: msg.text || 'Hình ảnh' }))
        .reverse();

const extractSharedFiles = (messages: UserMessage[]): SharedFile[] =>
    messages
        .filter((msg) => Boolean(msg.attachment))
        .map((msg) => ({
            ...msg.attachment!,
            id: msg.id,
            sharedAt: msg.sentAt,
        }))
        .reverse();

export const getConversation = async (roomId: string): Promise<Conversation> => {
    const response = await request('GET_ROOM_CHAT_MES', { name: roomId, page: 1 });
    const room = (response.data ?? {}) as RawRoomData;
    const rawMessages = getRoomMessages(room);
    const prefs = readPrefs();
    const messages = mergeRoomMessages(roomId, toMessages(rawMessages));
    const rawMembers = room.userList ?? room.user ?? room.users ?? room.members;
    return {
        id: roomId,
        type: 'group',
        name: room.name ?? roomId,
        description: DEFAULT_ROOM_PREVIEW,
        muted: prefs.mutedIds.includes(roomId),
        currentUserId: getUsername(),
        members: toMembers(rawMembers, rawMessages),
        messages,
        hasMoreMessages: rawMessages.length >= MESSAGE_PAGE_SIZE,
        sharedPhotos: extractSharedPhotos(messages),
        sharedFiles: extractSharedFiles(messages),
    };
};

export const getOlderMessages = async (
    roomId: string,
    page: number,
): Promise<{ messages: UserMessage[]; hasMore: boolean }> => {
    const response = await request('GET_ROOM_CHAT_MES', { name: roomId, page });
    const room = (response.data ?? {}) as RawRoomData;
    const rawMessages = getRoomMessages(room);
    const messages = toMessages(rawMessages);
    mergeRoomMessages(roomId, messages);
    return {
        messages,
        hasMore: rawMessages.length >= MESSAGE_PAGE_SIZE,
    };
};

export const getMembersOnline = async (names: string[]): Promise<Record<string, boolean>> => {
    const result: Record<string, boolean> = {};
    const targets = names.slice(0, MAX_PRESENCE_CHECKS);
    for (const name of targets) {
        try {
            const response = await request('CHECK_USER_ONLINE', { user: name });
            result[name] = Boolean((response.data as { status?: boolean } | undefined)?.status);
        } catch {
            break;
        }
    }
    names.forEach((name) => {
        result[name] ??= false;
    });
    return result;
};

const listeners = new Set<(event: ChatEvent) => void>();

const emit = (event: ChatEvent): void => {
    listeners.forEach((listener) => listener(event));
};

export const subscribeChatEvents = (listener: (event: ChatEvent) => void): (() => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

let activeRoomId: string | null = null;
let activeDirectPartner: string | null = null;

export const setActiveRoom = (roomId: string | null): void => {
    activeRoomId = roomId;
};

export const setActiveDirectChat = (partnerId: string | null): void => {
    activeDirectPartner = partnerId?.trim().toLowerCase() || null;
};

export const getUnreadCounts = () => getUnreadBreakdown();

export const getDirectUnreadCounts = (): Record<string, number> => ({ ...readPrefs().directUnread });

export const isRoomMuted = (roomId: string): boolean => readPrefs().mutedIds.includes(roomId);

const pendingSends: PendingSend[] = [];

const prunePendingSends = (): void => {
    const now = Date.now();
    for (let index = pendingSends.length - 1; index >= 0; index -= 1) {
        if (pendingSends[index].expiresAt < now) pendingSends.splice(index, 1);
    }
};

const handleIncomingRoomMessage = (raw: RawRoomMessage & { to: string }): void => {
    const roomId = raw.to;
    const fromMe = raw.name === getUsername();
    prunePendingSends();
    if (fromMe) {
        const confirmedIndex = pendingSends.findIndex((item) => item.roomId === roomId && item.text === raw.mes);
        if (confirmedIndex !== -1) {
            pendingSends.splice(confirmedIndex, 1);
            return;
        }
    }
    const message = toUserMessage({ ...raw, createAt: undefined });
    mergeRoomMessages(roomId, [message]);
    const prefs = readPrefs();
    const isViewing = roomId === activeRoomId && !document.hidden;
    if (!fromMe && !isViewing) prefs.unread[roomId] = (prefs.unread[roomId] ?? 0) + 1;
    if (!fromMe) prefs.archivedIds = prefs.archivedIds.filter((id) => id !== roomId);
    writePrefs(prefs);
    emit({
        type: 'message',
        roomId,
        message,
        fromMe,
        viewing: isViewing,
        unreadCount: prefs.unread[roomId] ?? 0,
        archived: prefs.archivedIds.includes(roomId),
    });
    emitUnread(prefs);
};

const handleIncomingDirectMessage = (raw: RawRoomMessage): void => {
    const username = getUsername();
    const fromMe = Boolean(username && raw.name.toLowerCase() === username.toLowerCase());
    const partnerId = (fromMe ? raw.to : raw.name)?.trim();
    if (!partnerId) return;

    const key = partnerId.toLowerCase();
    if (!fromMe) showChat(partnerId);

    const message = toUserMessage({ ...raw, createAt: undefined });
    const prefs = readPrefs();
    const isViewing = activeDirectPartner === key && !document.hidden;
    if (!fromMe && !isViewing) {
        prefs.directUnread[key] = (prefs.directUnread[key] ?? 0) + 1;
        writePrefs(prefs);
    }

    emit({
        type: 'directMessage',
        partnerId,
        message,
        fromMe,
        viewing: isViewing,
        unreadCount: prefs.directUnread[key] ?? 0,
    });
    emitUnread(prefs);
};

const handleServerEvent = (response: ServerResponse): void => {
    if (response.event !== 'SEND_CHAT') return;
    if (response.status === 'error') {
        prunePendingSends();
        const failed = pendingSends.shift();
        if (failed) {
            removeCachedRoomMessage(failed.roomId, failed.messageId);
            emit({ type: 'sendError', roomId: failed.roomId, messageId: failed.messageId, reason: toErrorMessage(response.mes) });
        }
        return;
    }
    const raw = response.data as RawRoomMessage | undefined;
    if (!raw) return;
    if (raw.type === ROOM_TYPE && raw.to) {
        handleIncomingRoomMessage({ ...raw, to: raw.to });
    } else if (raw.type !== ROOM_TYPE && raw.name) {
        handleIncomingDirectMessage(raw);
    }
};

export const startRealtime = (): (() => void) => {
    const removeMessageListener = wsService.addListener(handleServerEvent);
    const removeCloseListener = wsService.addCloseListener(markSessionStale);
    return () => {
        removeMessageListener();
        removeCloseListener();
    };
};

export const sendMessage = async (
    roomId: string,
    text: string,
    options?: SendMessageOptions,
): Promise<UserMessage> => {
    if (!wsService.isConnected()) throw new Error(DISCONNECTED_ERROR);
    const wireText = encodeMessagePayload(text, options);
    const message = toUserMessage({ name: getUsername(), mes: wireText });
    mergeRoomMessages(roomId, [message]);
    prunePendingSends();
    pendingSends.push({
        roomId,
        messageId: message.id,
        text: wireText,
        expiresAt: Date.now() + SEND_CONFIRM_WINDOW_MS,
    });
    wsService.sendMessage('SEND_CHAT', { type: 'room', to: roomId, mes: wireText });
    return message;
};

export const forwardMessage = async (
    target: ForwardTarget,
    text: string,
    options?: SendMessageOptions,
): Promise<void> => {
    if (target.type === 'group') {
        const message = await sendMessage(target.id, text, options);
        const prefs = readPrefs();
        emit({
            type: 'message',
            roomId: target.id,
            message,
            fromMe: true,
            viewing: target.id === activeRoomId && !document.hidden,
            unreadCount: prefs.unread[target.id] ?? 0,
            archived: prefs.archivedIds.includes(target.id),
        });
        return;
    }

    if (!wsService.isConnected()) throw new Error(DISCONNECTED_ERROR);
    const wireText = encodeMessagePayload(text, options);
    wsService.sendMessage('SEND_CHAT', { type: 'people', to: target.id, mes: wireText });
};

export const markConversationUnread = async (roomId: string): Promise<void> => {
    const prefs = readPrefs();
    prefs.unread[roomId] = Math.max(prefs.unread[roomId] ?? 0, 1);
    writePrefs(prefs);
    emitUnread(prefs);
};

export const markConversationRead = async (roomId: string): Promise<void> => {
    const prefs = readPrefs();
    delete prefs.unread[roomId];
    writePrefs(prefs);
    emitUnread(prefs);
};

export const markDirectChatRead = (partnerId: string): void => {
    const key = partnerId.trim().toLowerCase();
    if (!key) return;
    const prefs = readPrefs();
    if (!(key in prefs.directUnread)) return;
    delete prefs.directUnread[key];
    writePrefs(prefs);
    emitUnread(prefs);
};

export const markDirectChatUnread = (partnerId: string): void => {
    const key = partnerId.trim().toLowerCase();
    if (!key) return;
    const prefs = readPrefs();
    prefs.directUnread[key] = Math.max(prefs.directUnread[key] ?? 0, 1);
    writePrefs(prefs);
    emitUnread(prefs);
};

export const archiveConversation = async (roomId: string, archived: boolean): Promise<void> => {
    const prefs = readPrefs();
    prefs.archivedIds = archived
        ? [...new Set([...prefs.archivedIds, roomId])]
        : prefs.archivedIds.filter((id) => id !== roomId);
    writePrefs(prefs);
};

export const setConversationMuted = async (roomId: string, muted: boolean): Promise<void> => {
    const prefs = readPrefs();
    prefs.mutedIds = muted
        ? [...new Set([...prefs.mutedIds, roomId])]
        : prefs.mutedIds.filter((id) => id !== roomId);
    writePrefs(prefs);
};

const toJoinedRoom = (response: ServerResponse, fallbackName: string): ConversationSummary =>
    toSummary(
        { name: ((response.data ?? {}) as RawRoomData).name ?? fallbackName, type: ROOM_TYPE, actionTime: new Date().toISOString() },
        readPrefs(),
    );

export const createRoom = async (name: string): Promise<ConversationSummary> =>
    toJoinedRoom(await request('CREATE_ROOM', { name }), name);

export const joinRoom = async (name: string): Promise<ConversationSummary> =>
    toJoinedRoom(await request('JOIN_ROOM', { name }), name);

export const leaveConversation = async (roomId: string): Promise<void> => {
    await request('OUT_ROOM', { name: roomId });
    ROOM_MESSAGES_CACHE.delete(getRoomCacheKey(roomId));
    const prefs = readPrefs();
    delete prefs.unread[roomId];
    prefs.mutedIds = prefs.mutedIds.filter((id) => id !== roomId);
    prefs.archivedIds = prefs.archivedIds.filter((id) => id !== roomId);
    writePrefs(prefs);
    emitUnread(prefs);
};