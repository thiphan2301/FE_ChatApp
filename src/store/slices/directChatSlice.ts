import { createSlice } from '@reduxjs/toolkit';
import type { PayloadAction } from '@reduxjs/toolkit';
import {
    DISCONNECTED_ERROR,
    HISTORY_PAGE_SIZE,
    fetchChatHistory,
    fetchChatList,
    fetchUserOnline,
    getCurrentUsername,
    sendChatMessage,
} from '../../services/directChatService';
import type { DirectChat, DirectMessage, PendingSend } from '../../types/directChat';
import type { ForwardTarget } from '../../types';
import { getHiddenChats, hideChat, showChat } from '../../utils/hiddenChats';
import { signOutUser } from '../actions';
import { createAppAsyncThunk, getErrorMessage } from '../hooks';
import type { AppDispatch, RootState } from '../index';
import type { LoadStatus } from './profileSlice';

const SEND_CONFIRM_WINDOW_MS = 10000;
const LOAD_FAILED_MESSAGE = 'Không tải được danh sách trò chuyện. Vui lòng thử lại.';
const SEND_FAILED_MESSAGE = 'Không gửi được tin nhắn. Vui lòng thử lại.';

type Thunk<Result = void> = (dispatch: AppDispatch, getState: () => RootState) => Result;

export interface DirectChatState {
    chatList: DirectChat[];
    listStatus: LoadStatus;
    chatTarget: string | null;
    selectedChat: DirectChat | null;
    // Tăng mỗi khi đổi cuộc trò chuyện để bỏ qua phản hồi của cuộc trò chuyện cũ.
    selection: number;
    messages: DirectMessage[];
    page: number;
    hasMore: boolean;
    loadingOlder: boolean;
    onlineUsers: Record<string, boolean>;
    pendingSends: PendingSend[];
    sendError: string | null;
}

const initialState: DirectChatState = {
    chatList: [],
    listStatus: 'idle',
    chatTarget: null,
    selectedChat: null,
    selection: 0,
    messages: [],
    page: 1,
    hasMore: true,
    loadingOlder: false,
    onlineUsers: {},
    pendingSends: [],
    sendError: null,
};

const sameChat = (chat: DirectChat, name: string): boolean =>
    chat.type === 0 && typeof chat.name === 'string' && chat.name.toLowerCase() === name.toLowerCase();

// Tin server trả về do chính mình gửi: khớp với tin đã hiển thị tạm thì bỏ qua.
export const findPendingIndex = (
    pending: PendingSend[],
    raw: DirectMessage,
    currentUser: string,
    now: number,
): number => {
    const sender = raw.name || raw.from || '';
    if (sender !== currentUser) return -1;
    return pending.findIndex((item) => item.expiresAt > now && item.to === (raw.to || '') && item.mes === raw.mes);
};

const partnerOf = (raw: DirectMessage, currentUser: string): string | null => {
    const sender = raw.name || raw.from || '';
    if (sender && sender !== currentUser) return sender;
    return typeof raw.to === 'string' && raw.to !== currentUser ? raw.to : null;
};

const resetConversation = (state: DirectChatState): void => {
    state.selection += 1;
    state.messages = [];
    state.page = 1;
    state.hasMore = true;
    state.loadingOlder = false;
};

let localCounter = 0;

export const loadDirectChats = createAppAsyncThunk<DirectChat[], void>(
    'directChat/loadDirectChats',
    async (_arg, { getState, rejectWithValue }) => {
        try {
            const list = await fetchChatList();
            const target = getState().directChat.chatTarget;
            const hidden = getHiddenChats();
            if (target) {
                showChat(target);
                hidden.delete(target.toLowerCase());
            }
            const visible = list.filter(
                (chat) => chat.type === 0 && typeof chat.name === 'string' && !hidden.has(chat.name.toLowerCase()),
            );
            const targetIsListed = target ? visible.some((chat) => sameChat(chat, target)) : false;
            return target && !targetIsListed ? [{ name: target, type: 0 }, ...visible] : visible;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, LOAD_FAILED_MESSAGE));
        }
    },
    { condition: (_arg, { getState }) => getState().directChat.listStatus !== 'loading' },
);

interface FetchHistoryArg {
    chat: DirectChat;
    page: number;
    selection: number;
}

export const fetchHistory = createAppAsyncThunk<DirectMessage[], FetchHistoryArg>(
    'directChat/fetchHistory',
    async ({ chat, page }, { rejectWithValue }) => {
        try {
            return await fetchChatHistory(chat, page);
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, LOAD_FAILED_MESSAGE));
        }
    },
    {
        condition: ({ page }, { getState }) => page === 1 || !getState().directChat.loadingOlder,
    },
);

export const checkUserOnline = createAppAsyncThunk<{ name: string; online: boolean }, string>(
    'directChat/checkUserOnline',
    async (name) => ({ name, online: await fetchUserOnline(name) }),
);

export const sendDirectMessage = createAppAsyncThunk<void, { chat: DirectChat; wireText: string }>(
    'directChat/sendDirectMessage',
    async ({ chat, wireText }, { dispatch, rejectWithValue }) => {
        try {
            sendChatMessage(chat, wireText);
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, DISCONNECTED_ERROR));
        }
        dispatch(optimisticMessageAdded(chat.name, wireText));
    },
);

const chatSlice = createSlice({
    name: 'directChat',
    initialState,
    reducers: {
        chatTargetSet(state, action: PayloadAction<string | null>) {
            state.chatTarget = action.payload;
        },
        chatSelected(state, action: PayloadAction<DirectChat>) {
            state.selectedChat = action.payload;
            state.sendError = null;
            resetConversation(state);
        },
        chatHidden(state, action: PayloadAction<string>) {
            const name = action.payload;
            state.chatList = state.chatList.filter((chat) => !sameChat(chat, name));
            if (state.selectedChat && sameChat(state.selectedChat, name)) {
                state.selectedChat = null;
                resetConversation(state);
            }
        },
        chatEnsured(state, action: PayloadAction<string>) {
            const name = action.payload;
            if (!state.chatList.some((chat) => sameChat(chat, name))) {
                state.chatList.unshift({ name, type: 0, actionTime: '' });
            }
        },
        sendErrorSet(state, action: PayloadAction<string | null>) {
            state.sendError = action.payload;
        },
        optimisticMessageAdded: {
            reducer(
                state,
                action: PayloadAction<{ to: string; mes: string; localId: string; name: string; createAt: string; expiresAt: number }>,
            ) {
                const { to, mes, localId, name, createAt, expiresAt } = action.payload;
                state.pendingSends.push({ to, mes, localId, expiresAt });
                state.messages.push({ _localId: localId, name, mes, createAt });
            },
            prepare(to: string, mes: string) {
                localCounter += 1;
                const now = new Date();
                return {
                    payload: {
                        to,
                        mes,
                        localId: `local-${now.getTime()}-${localCounter}`,
                        name: getCurrentUsername() || 'Unknown',
                        createAt: `${now.toLocaleDateString()} ${now.toLocaleTimeString()}`,
                        expiresAt: now.getTime() + SEND_CONFIRM_WINDOW_MS,
                    },
                };
            },
        },
        messageReceived(state, action: PayloadAction<{ raw: DirectMessage; currentUser: string; now: number }>) {
            const { raw, currentUser, now } = action.payload;
            state.pendingSends = state.pendingSends.filter((item) => item.expiresAt > now);

            const echoIndex = findPendingIndex(state.pendingSends, raw, currentUser, now);
            if (echoIndex !== -1) {
                state.pendingSends.splice(echoIndex, 1);
                return;
            }

            const sender = raw.name || raw.from || '';
            const active = state.selectedChat;
            const belongsToActive =
                active &&
                ((raw.type === 1 && active.type === 1 && raw.to === active.name) ||
                    (raw.type !== 1 && active.type === 0 && (sender === active.name || raw.to === active.name)));
            if (belongsToActive) state.messages.push(raw);
            if (sender) state.onlineUsers[sender] = true;

            if (raw.type !== 1) {
                const partner = partnerOf(raw, currentUser);
                if (!partner) return;
                const existing = state.chatList.find((chat) => sameChat(chat, partner));
                if (existing) {
                    state.chatList = [{ ...existing }, ...state.chatList.filter((chat) => !sameChat(chat, partner))];
                } else {
                    state.chatList.unshift({ name: partner, type: 0, actionTime: raw.createAt || '' });
                }
            }
        },
        sendFailed(state, action: PayloadAction<string | undefined>) {
            const failed = state.pendingSends.shift();
            if (!failed) return;
            state.messages = state.messages.filter((item) => item._localId !== failed.localId);
            if (state.selectedChat?.name === failed.to) {
                state.sendError = action.payload || SEND_FAILED_MESSAGE;
            }
        },
    },
    extraReducers: (builder) => {
        builder
            .addCase(loadDirectChats.pending, (state) => {
                state.listStatus = 'loading';
            })
            .addCase(loadDirectChats.fulfilled, (state, action) => {
                state.listStatus = 'succeeded';
                state.chatList = action.payload;
            })
            .addCase(loadDirectChats.rejected, (state) => {
                state.listStatus = 'failed';
            })
            .addCase(fetchHistory.pending, (state, action) => {
                if (action.meta.arg.page > 1 && action.meta.arg.selection === state.selection) state.loadingOlder = true;
            })
            .addCase(fetchHistory.fulfilled, (state, action) => {
                const { page, selection } = action.meta.arg;
                if (selection !== state.selection) return;
                state.messages = page === 1 ? action.payload : [...action.payload, ...state.messages];
                state.page = page;
                state.hasMore = action.payload.length >= HISTORY_PAGE_SIZE;
                state.loadingOlder = false;
            })
            .addCase(fetchHistory.rejected, (state, action) => {
                if (action.meta.arg.selection === state.selection) state.loadingOlder = false;
            })
            .addCase(checkUserOnline.fulfilled, (state, action) => {
                state.onlineUsers[action.payload.name] = action.payload.online;
            })
            .addCase(sendDirectMessage.fulfilled, (state) => {
                state.sendError = null;
            })
            .addCase(sendDirectMessage.rejected, (state, action) => {
                state.sendError = action.payload ?? SEND_FAILED_MESSAGE;
            })
            .addCase(signOutUser.fulfilled, () => initialState);
    },
});

export const {
    chatTargetSet,
    chatSelected,
    chatHidden,
    chatEnsured,
    sendErrorSet,
    optimisticMessageAdded,
    messageReceived,
    sendFailed,
} = chatSlice.actions;

export default chatSlice.reducer;

// ---- Các thunk phối hợp nhiều action ----

export const openDirectChat =
    (chat: DirectChat): Thunk<Promise<unknown>> =>
    (dispatch, getState) => {
        dispatch(chatSelected(chat));
        const { selection } = getState().directChat;
        const requests: Promise<unknown>[] = [dispatch(fetchHistory({ chat, page: 1, selection }))];
        if (chat.type === 0) requests.push(dispatch(checkUserOnline(chat.name)));
        return Promise.all(requests);
    };

export const initDirectChat = (): Thunk<Promise<void>> => async (dispatch, getState) => {
    const result = await dispatch(loadDirectChats());
    if (!loadDirectChats.fulfilled.match(result)) return;

    const { chatTarget, chatList, selectedChat } = getState().directChat;
    if (chatTarget) {
        // Ưu tiên người dùng được chuyển đến từ trang tìm kiếm.
        const targetChat = chatList.find((chat) => sameChat(chat, chatTarget)) ?? { name: chatTarget, type: 0 };
        dispatch(chatTargetSet(null));
        await dispatch(openDirectChat(targetChat));
    } else if (selectedChat) {
        // Quay lại trang: giữ nguyên cuộc trò chuyện đang mở và làm mới tin nhắn.
        const { selection } = getState().directChat;
        await Promise.all([
            dispatch(fetchHistory({ chat: selectedChat, page: 1, selection })),
            dispatch(checkUserOnline(selectedChat.name)),
        ]);
    } else if (chatList[0]) {
        await dispatch(openDirectChat(chatList[0]));
    }
};

export const loadOlderDirectMessages = (): Thunk => (dispatch, getState) => {
    const { selectedChat, hasMore, page, selection } = getState().directChat;
    if (!selectedChat || !hasMore) return;
    void dispatch(fetchHistory({ chat: selectedChat, page: page + 1, selection }));
};

export const hideDirectChat =
    (chat: DirectChat): Thunk =>
    (dispatch) => {
        if (chat.type !== 0) return;
        hideChat(chat.name);
        dispatch(chatHidden(chat.name));
    };

export const receiveDirectMessage =
    (raw: DirectMessage): Thunk =>
    (dispatch, getState) => {
        const currentUser = getCurrentUsername();
        const now = Date.now();
        const isEcho = findPendingIndex(getState().directChat.pendingSends, raw, currentUser, now) !== -1;
        if (!isEcho && raw.type !== 1) {
            const partner = partnerOf(raw, currentUser);
            if (partner) showChat(partner);
        }
        dispatch(messageReceived({ raw, currentUser, now }));
    };

export const recordForwardedMessage =
    (target: ForwardTarget, wireText: string): Thunk =>
    (dispatch, getState) => {
        const { selectedChat } = getState().directChat;
        const isActiveChat =
            selectedChat && selectedChat.name === target.id && (selectedChat.type === 1) === (target.type === 'group');
        if (isActiveChat) dispatch(optimisticMessageAdded(target.id, wireText));
        if (target.type === 'direct') {
            showChat(target.id);
            dispatch(chatEnsured(target.id));
        }
    };
