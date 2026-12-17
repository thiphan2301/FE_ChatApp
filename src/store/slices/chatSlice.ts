import { createSlice } from '@reduxjs/toolkit';
import type { PayloadAction } from '@reduxjs/toolkit';
import {
    archiveConversation,
    createRoom,
    forwardMessage,
    getConversation,
    getConversationSummaries,
    getMembersOnline,
    getOlderMessages,
    joinRoom,
    leaveConversation,
    markConversationUnread,
    sendMessage,
    setConversationMuted,
} from '../../services/chatService';
import type {
    Conversation,
    ConversationSummary,
    ForwardTarget,
    SendMessageOptions,
    SharedFile,
    SharedPhoto,
    UserMessage,
} from '../../types';
import { parseDateTime } from '../../utils/helpers';
import { formatAttachmentLabel } from '../../utils/messageCodec';
import { signOutUser } from '../actions';
import { createAppAsyncThunk, getErrorMessage } from '../hooks';
import type { RootState } from '../index';
import type { LoadStatus } from './profileSlice';

const SEND_FAILED_MESSAGE = 'Không gửi được tin nhắn. Vui lòng thử lại.';
const LOAD_OLDER_FAILED_MESSAGE = 'Không tải được tin nhắn cũ hơn. Vui lòng thử lại.';
const LEAVE_FAILED_MESSAGE = 'Không thể rời phòng. Vui lòng thử lại.';
const FORWARD_FAILED_MESSAGE = 'Không chuyển tiếp được tin nhắn. Vui lòng thử lại.';
const LOAD_FAILED_MESSAGE = 'Không tải được dữ liệu. Vui lòng thử lại.';

interface Presence {
    roomId: string;
    online: Record<string, boolean>;
}

interface UnreadCounts {
    total: number;
    groupTotal: number;
    directTotal: number;
}

export interface ChatState {
    summaries: ConversationSummary[];
    summariesStatus: LoadStatus;
    initialId: string | null;
    selectedId: string | null;
    conversation: Conversation | null;
    conversationStatus: LoadStatus;
    requestedId: string | null;
    page: number;
    loadingOlder: boolean;
    presence: Presence | null;
    notice: string | null;
    offline: boolean;
    unreadCounts: UnreadCounts;
}

const initialState: ChatState = {
    summaries: [],
    summariesStatus: 'idle',
    initialId: null,
    selectedId: null,
    conversation: null,
    conversationStatus: 'idle',
    requestedId: null,
    page: 1,
    loadingOlder: false,
    presence: null,
    notice: null,
    offline: false,
    unreadCounts: { total: 0, groupTotal: 0, directTotal: 0 },
};

export const activeIdOf = (chat: ChatState): string | null => {
    const { summaries, selectedId, initialId } = chat;
    const chosen = summaries.some((item) => item.id === selectedId)
        ? selectedId
        : summaries.find((item) => item.id === initialId && !item.archived)?.id;
    return chosen ?? summaries.find((item) => !item.archived)?.id ?? null;
};

const nextRoomIdOf = (chat: ChatState, leavingId: string): string | null =>
    chat.summaries.find((item) => item.id !== leavingId && !item.archived)?.id ?? null;

export const selectActiveId = (state: RootState): string | null => activeIdOf(state.chat);

const sortByRecent = (items: ConversationSummary[]): ConversationSummary[] =>
    [...items].sort(
        (first, second) =>
            parseDateTime(second.lastMessageAt).getTime() - parseDateTime(first.lastMessageAt).getTime(),
    );

const findFirstUnreadId = (messages: UserMessage[], unreadCount: number): string | undefined =>
    unreadCount > 0 ? messages[Math.max(messages.length - unreadCount, 0)]?.id : undefined;

const toPreview = (message: UserMessage, fromMe: boolean): string => {
    const attachmentLabel = message.attachment
        ? formatAttachmentLabel(message.attachment)
        : message.imageUrl
          ? '[Hình ảnh]'
          : '';
    const trimmed = message.text.trim();
    const body = trimmed ? (attachmentLabel ? `${attachmentLabel} ${trimmed}` : trimmed) : attachmentLabel;
    return `${fromMe ? 'Bạn' : message.senderId}: ${body}`;
};

const mergeSharedPhotos = (existing: SharedPhoto[], incoming: UserMessage[], prepend: boolean): SharedPhoto[] => {
    const added = incoming
        .filter((msg) => Boolean(msg.imageUrl) && !existing.some((photo) => photo.id === msg.id))
        .map((msg) => ({ id: msg.id, url: msg.imageUrl as string, alt: msg.text || 'Hình ảnh' }));
    if (added.length === 0) return existing;
    return prepend ? [...added.reverse(), ...existing] : [...existing, ...added.reverse()];
};

const mergeSharedFiles = (existing: SharedFile[], incoming: UserMessage[], prepend: boolean): SharedFile[] => {
    const added = incoming
        .filter((msg) => Boolean(msg.attachment) && !existing.some((file) => file.id === msg.id))
        .map((msg) => ({ ...msg.attachment!, id: msg.id, sharedAt: msg.sentAt }));
    if (added.length === 0) return existing;
    return prepend ? [...added.reverse(), ...existing] : [...existing, ...added.reverse()];
};

interface FetchOptions {
    silent?: boolean;
}

export const fetchSummaries = createAppAsyncThunk<ConversationSummary[], FetchOptions>(
    'chat/fetchSummaries',
    async (_options, { rejectWithValue }) => {
        try {
            return await getConversationSummaries();
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, LOAD_FAILED_MESSAGE));
        }
    },
    {
        condition: (options, { getState }) =>
            Boolean(options.silent) || getState().chat.summariesStatus !== 'loading',
    },
);

interface FetchConversationArg {
    roomId: string;
    unreadAtOpen: number;
    silent?: boolean;
}

export const fetchConversation = createAppAsyncThunk<Conversation, FetchConversationArg>(
    'chat/fetchConversation',
    async ({ roomId, unreadAtOpen }, { rejectWithValue }) => {
        try {
            const data = await getConversation(roomId);
            return { ...data, firstUnreadMessageId: findFirstUnreadId(data.messages, unreadAtOpen) };
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, LOAD_FAILED_MESSAGE));
        }
    },
    {
        condition: ({ roomId, silent }, { getState }) => {
            const { requestedId, conversationStatus } = getState().chat;
            return Boolean(silent) || !(requestedId === roomId && conversationStatus === 'loading');
        },
    },
);

interface OlderMessagesResult {
    roomId: string;
    messages: UserMessage[];
    hasMore: boolean;
    page: number;
}

export const fetchOlderMessages = createAppAsyncThunk<OlderMessagesResult, void>(
    'chat/fetchOlderMessages',
    async (_arg, { getState, rejectWithValue }) => {
        const { conversation, page } = getState().chat;
        if (!conversation) return rejectWithValue(LOAD_OLDER_FAILED_MESSAGE);
        try {
            const nextPage = page + 1;
            const { messages, hasMore } = await getOlderMessages(conversation.id, nextPage);
            return { roomId: conversation.id, messages, hasMore, page: nextPage };
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, LOAD_OLDER_FAILED_MESSAGE));
        }
    },
    {
        condition: (_arg, { getState }) => {
            const { conversation, loadingOlder } = getState().chat;
            return Boolean(conversation) && !loadingOlder;
        },
    },
);

interface SendResult {
    roomId: string;
    message: UserMessage;
}

export const sendRoomMessage = createAppAsyncThunk<SendResult, { text: string; options?: SendMessageOptions }>(
    'chat/sendRoomMessage',
    async ({ text, options }, { getState, rejectWithValue }) => {
        const roomId = selectActiveId(getState());
        if (!roomId) return rejectWithValue(SEND_FAILED_MESSAGE);
        try {
            return { roomId, message: await sendMessage(roomId, text, options) };
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, SEND_FAILED_MESSAGE));
        }
    },
);

export const markRoomUnread = createAppAsyncThunk<string, string>('chat/markRoomUnread', async (roomId) => {
    await markConversationUnread(roomId);
    return roomId;
});

export const toggleRoomArchive = createAppAsyncThunk<{ id: string; archived: boolean }, string>(
    'chat/toggleRoomArchive',
    async (roomId, { getState, rejectWithValue }) => {
        const target = getState().chat.summaries.find((item) => item.id === roomId);
        if (!target) return rejectWithValue(LOAD_FAILED_MESSAGE);
        await archiveConversation(roomId, !target.archived);
        return { id: roomId, archived: !target.archived };
    },
);

export const setRoomMuted = createAppAsyncThunk<boolean, boolean>(
    'chat/setRoomMuted',
    async (muted, { getState, rejectWithValue }) => {
        const roomId = selectActiveId(getState());
        if (!roomId) return rejectWithValue(LOAD_FAILED_MESSAGE);
        await setConversationMuted(roomId, muted);
        return muted;
    },
);

export const createNewRoom = createAppAsyncThunk<ConversationSummary, string>(
    'chat/createNewRoom',
    async (name, { rejectWithValue }) => {
        try {
            return await createRoom(name);
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, LOAD_FAILED_MESSAGE));
        }
    },
);

export const joinExistingRoom = createAppAsyncThunk<ConversationSummary, string>(
    'chat/joinExistingRoom',
    async (name, { rejectWithValue }) => {
        try {
            return await joinRoom(name);
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, LOAD_FAILED_MESSAGE));
        }
    },
);

export const leaveRoom = createAppAsyncThunk<string, string>(
    'chat/leaveRoom',
    async (roomId, { rejectWithValue }) => {
        try {
            await leaveConversation(roomId);
            return roomId;
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, LEAVE_FAILED_MESSAGE));
        }
    },
);

export const forwardToTarget = createAppAsyncThunk<void, { target: ForwardTarget; message: UserMessage }>(
    'chat/forwardToTarget',
    async ({ target, message }, { rejectWithValue }) => {
        try {
            await forwardMessage(target, message.text, {
                forwardedFrom: message.forwardedFrom || message.senderId,
                imageUrl: message.imageUrl,
                attachment: message.attachment,
            });
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, FORWARD_FAILED_MESSAGE));
        }
    },
);

export const refreshPresence = createAppAsyncThunk<Presence | null, string>(
    'chat/refreshPresence',
    async (currentUserId, { getState }) => {
        const { conversation } = getState().chat;
        if (!conversation) return null;
        const names = conversation.members.map((member) => member.id).filter((name) => name !== currentUserId);
        return { roomId: conversation.id, online: await getMembersOnline(names) };
    },
);

interface MessageReceivedPayload {
    roomId: string;
    message: UserMessage;
    fromMe: boolean;
    unreadCount: number;
    archived: boolean;
}

const appendMessage = (conversation: Conversation, message: UserMessage): void => {
    if (conversation.messages.some((item) => item.id === message.id)) return;
    conversation.messages = [...conversation.messages, message];
    conversation.sharedPhotos = mergeSharedPhotos(conversation.sharedPhotos, [message], true);
    conversation.sharedFiles = mergeSharedFiles(conversation.sharedFiles, [message], true);
};

const addRoom = (state: ChatState, room: ConversationSummary): void => {
    if (!state.summaries.some((item) => item.id === room.id)) {
        state.summaries = sortByRecent([room, ...state.summaries]);
    }
    state.selectedId = room.id;
    state.notice = null;
};

const chatSlice = createSlice({
    name: 'chat',
    initialState,
    reducers: {
        roomSelected(state, action: PayloadAction<string>) {
            state.selectedId = action.payload;
            state.notice = null;
        },
        roomRead(state, action: PayloadAction<string>) {
            const room = state.summaries.find((item) => item.id === action.payload);
            if (room) room.unreadCount = 0;
        },
        conversationCleared(state) {
            state.conversation = null;
            state.conversationStatus = 'succeeded';
            state.requestedId = null;
        },
        messageReceived(state, action: PayloadAction<MessageReceivedPayload>) {
            const { roomId, message, fromMe, unreadCount, archived } = action.payload;
            if (state.conversation && state.conversation.id === roomId && roomId === activeIdOf(state)) {
                appendMessage(state.conversation, message);
            }
            state.summaries = sortByRecent(
                state.summaries.map((item) =>
                    item.id === roomId
                        ? {
                              ...item,
                              lastMessagePreview: toPreview(message, fromMe),
                              lastMessageAt: message.sentAt,
                              unreadCount,
                              archived,
                          }
                        : item,
                ),
            );
        },
        messageSendFailed(state, action: PayloadAction<{ messageId: string; reason: string }>) {
            const { messageId, reason } = action.payload;
            if (state.conversation) {
                state.conversation.messages = state.conversation.messages.filter((item) => item.id !== messageId);
                state.conversation.sharedPhotos = state.conversation.sharedPhotos.filter(
                    (photo) => photo.id !== messageId,
                );
                state.conversation.sharedFiles = state.conversation.sharedFiles.filter(
                    (file) => file.id !== messageId,
                );
            }
            state.notice = reason;
        },
        noticeDismissed(state) {
            state.notice = null;
        },
        offlineChanged(state, action: PayloadAction<boolean>) {
            state.offline = action.payload;
        },
        unreadCountsChanged(state, action: PayloadAction<UnreadCounts>) {
            state.unreadCounts = action.payload;
        },
    },
    extraReducers: (builder) => {
        builder
            .addCase(fetchSummaries.pending, (state, action) => {
                if (!action.meta.arg.silent) state.summariesStatus = 'loading';
            })
            .addCase(fetchSummaries.fulfilled, (state, action) => {
                state.summariesStatus = 'succeeded';
                state.summaries = action.payload;
                if (state.initialId === null) {
                    state.initialId = action.payload.find((item) => !item.archived)?.id ?? null;
                }
            })
            .addCase(fetchSummaries.rejected, (state, action) => {
                if (!action.meta.arg.silent) state.summariesStatus = 'failed';
            })
            .addCase(fetchConversation.pending, (state, action) => {
                if (action.meta.arg.silent) return;
                state.requestedId = action.meta.arg.roomId;
                state.conversationStatus = 'loading';
                state.conversation = null;
                state.page = 1;
            })
            .addCase(fetchConversation.fulfilled, (state, action) => {
                if (state.requestedId !== action.meta.arg.roomId) return;
                state.conversation = action.payload;
                state.conversationStatus = 'succeeded';
                state.page = 1;
            })
            .addCase(fetchConversation.rejected, (state, action) => {
                if (action.meta.arg.silent || state.requestedId !== action.meta.arg.roomId) return;
                state.conversationStatus = 'failed';
            })
            .addCase(fetchOlderMessages.pending, (state) => {
                state.loadingOlder = true;
            })
            .addCase(fetchOlderMessages.fulfilled, (state, action) => {
                state.loadingOlder = false;
                const { roomId, messages, hasMore, page } = action.payload;
                if (state.conversation?.id !== roomId) return;
                state.page = page;
                state.conversation.messages = [...messages, ...state.conversation.messages];
                state.conversation.hasMoreMessages = hasMore;
                state.conversation.sharedPhotos = mergeSharedPhotos(state.conversation.sharedPhotos, messages, false);
                state.conversation.sharedFiles = mergeSharedFiles(state.conversation.sharedFiles, messages, false);
            })
            .addCase(fetchOlderMessages.rejected, (state, action) => {
                state.loadingOlder = false;
                if (action.payload) state.notice = LOAD_OLDER_FAILED_MESSAGE;
            })
            .addCase(sendRoomMessage.fulfilled, (state, action) => {
                const { roomId, message } = action.payload;
                state.notice = null;
                if (state.conversation?.id === roomId) appendMessage(state.conversation, message);
                state.summaries = sortByRecent(
                    state.summaries.map((item) =>
                        item.id === roomId
                            ? { ...item, lastMessagePreview: toPreview(message, true), lastMessageAt: message.sentAt }
                            : item,
                    ),
                );
            })
            .addCase(sendRoomMessage.rejected, (state, action) => {
                state.notice = action.payload ?? SEND_FAILED_MESSAGE;
            })
            .addCase(markRoomUnread.fulfilled, (state, action) => {
                const room = state.summaries.find((item) => item.id === action.payload);
                if (room) room.unreadCount = Math.max(room.unreadCount, 1);
            })
            .addCase(toggleRoomArchive.fulfilled, (state, action) => {
                const { id, archived } = action.payload;
                const wasActive = activeIdOf(state) === id;
                const room = state.summaries.find((item) => item.id === id);
                if (room) room.archived = archived;
                if (wasActive && archived) state.selectedId = nextRoomIdOf(state, id);
            })
            .addCase(setRoomMuted.fulfilled, (state, action) => {
                if (state.conversation) state.conversation.muted = action.payload;
            })
            .addCase(createNewRoom.fulfilled, (state, action) => addRoom(state, action.payload))
            .addCase(joinExistingRoom.fulfilled, (state, action) => addRoom(state, action.payload))
            .addCase(leaveRoom.fulfilled, (state, action) => {
                const roomId = action.payload;
                const wasActive = activeIdOf(state) === roomId;
                state.summaries = state.summaries.filter((item) => item.id !== roomId);
                if (wasActive) state.selectedId = nextRoomIdOf(state, roomId);
                state.notice = null;
            })
            .addCase(leaveRoom.rejected, (state, action) => {
                state.notice = action.payload ?? LEAVE_FAILED_MESSAGE;
            })
            .addCase(refreshPresence.fulfilled, (state, action) => {
                if (action.payload && state.conversation?.id === action.payload.roomId) {
                    state.presence = action.payload;
                }
            })
            .addCase(signOutUser.fulfilled, () => initialState);
    },
});

export const {
    roomSelected,
    roomRead,
    conversationCleared,
    messageReceived,
    messageSendFailed,
    noticeDismissed,
    offlineChanged,
    unreadCountsChanged,
} = chatSlice.actions;

export default chatSlice.reducer;
