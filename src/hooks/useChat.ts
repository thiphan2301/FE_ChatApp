import { useEffect, useMemo, useRef } from 'react';
import {
    getUnreadCounts,
    markConversationRead,
    markSessionStale,
    setActiveRoom,
    startRealtime,
    subscribeChatEvents,
} from '../services/chatService';
import { startMessageNotifications } from '../services/notificationService';
import { wsService } from '../services/websocketService';
import { useAppDispatch, useAppSelector, useAppStore } from '../store/hooks';
import {
    conversationCleared,
    createNewRoom as createNewRoomThunk,
    fetchConversation,
    fetchOlderMessages,
    fetchSummaries,
    forwardToTarget,
    joinExistingRoom as joinExistingRoomThunk,
    leaveRoom as leaveRoomThunk,
    markRoomUnread,
    messageReceived,
    messageSendFailed,
    noticeDismissed,
    offlineChanged,
    refreshPresence,
    roomRead,
    roomSelected,
    selectActiveId,
    sendRoomMessage,
    setRoomMuted,
    toggleRoomArchive,
    unreadCountsChanged,
} from '../store/slices/chatSlice';
import type { LoadStatus } from '../store/slices/profileSlice';
import type { Conversation, ForwardTarget, SendMessageOptions, UserMessage } from '../types';

const GENERIC_ERROR = 'Có lỗi xảy ra. Vui lòng thử lại.';
const CONNECTION_POLL_MS = 1000;
const OFFLINE_AFTER_POLLS = 2;
const PRESENCE_REFRESH_MS = 30000;

type ViewStatus = 'loading' | 'error' | 'ready';

const toViewStatus = (status: LoadStatus): ViewStatus =>
    status === 'failed' ? 'error' : status === 'succeeded' ? 'ready' : 'loading';

const withPresence = (
    conversation: Conversation | null,
    presence: { roomId: string; online: Record<string, boolean> } | null,
): Conversation | null => {
    if (!conversation) return null;
    const known = presence?.roomId === conversation.id ? presence.online : {};
    return {
        ...conversation,
        members: conversation.members.map((member) => ({
            ...member,
            online: member.id === conversation.currentUserId || Boolean(known[member.id]),
        })),
    };
};

export const useChatRealtime = () => {
    const dispatch = useAppDispatch();

    useEffect(() => {
        dispatch(unreadCountsChanged(getUnreadCounts()));
        const stopRealtime = startRealtime();
        const stopNotifications = startMessageNotifications();
        const stopEvents = subscribeChatEvents((event) => {
            if (event.type === 'message') {
                dispatch(
                    messageReceived({
                        roomId: event.roomId,
                        message: event.message,
                        fromMe: event.fromMe,
                        unreadCount: event.unreadCount,
                        archived: event.archived,
                    }),
                );
            }
            if (event.type === 'sendError') {
                dispatch(messageSendFailed({ messageId: event.messageId, reason: event.reason }));
            }
            if (event.type === 'unread') {
                dispatch(
                    unreadCountsChanged({
                        total: event.total,
                        groupTotal: event.groupTotal,
                        directTotal: event.directTotal,
                    }),
                );
            }
        });
        return () => {
            stopRealtime();
            stopNotifications();
            stopEvents();
        };
    }, [dispatch]);
};

export const useUnreadCounts = () => useAppSelector((state) => state.chat.unreadCounts);

export const useChat = () => {
    const dispatch = useAppDispatch();
    const store = useAppStore();
    const chat = useAppSelector((state) => state.chat);
    const activeId = useAppSelector(selectActiveId);
    const wasOffline = useRef(false);

    const roomId = chat.conversation?.id ?? null;
    const currentUserId = chat.conversation?.currentUserId ?? '';
    const memberKey = chat.conversation?.members.map((member) => member.id).join('|') ?? '';

    useEffect(() => {
        const alreadyLoaded = store.getState().chat.summariesStatus === 'succeeded';
        void dispatch(fetchSummaries({ silent: alreadyLoaded }));
    }, [dispatch, store]);

    useEffect(() => {
        if (!activeId) {
            dispatch(conversationCleared());
            return;
        }
        const state = store.getState().chat;
        void dispatch(
            fetchConversation({
                roomId: activeId,
                unreadAtOpen: state.summaries.find((item) => item.id === activeId)?.unreadCount ?? 0,
                silent: state.conversation?.id === activeId,
            }),
        );
    }, [activeId, dispatch, store]);

    useEffect(() => {
        setActiveRoom(activeId);
        if (activeId) {
            void markConversationRead(activeId);
            dispatch(roomRead(activeId));
        }
        return () => setActiveRoom(null);
    }, [activeId, dispatch]);

    useEffect(() => {
        let lastOffline = store.getState().chat.offline;
        let missedPolls = 0;
        const timer = window.setInterval(() => {
            missedPolls = wsService.isConnected() ? 0 : missedPolls + 1;
            const nextOffline = missedPolls >= OFFLINE_AFTER_POLLS;
            if (nextOffline === lastOffline) return;
            lastOffline = nextOffline;
            dispatch(offlineChanged(nextOffline));
        }, CONNECTION_POLL_MS);
        return () => window.clearInterval(timer);
    }, [dispatch, store]);

    useEffect(() => {
        if (chat.offline) {
            wasOffline.current = true;
            markSessionStale();
            return;
        }
        if (!wasOffline.current) return;
        wasOffline.current = false;
        void dispatch(fetchSummaries({ silent: true }));
        const current = selectActiveId(store.getState());
        if (current) void dispatch(fetchConversation({ roomId: current, unreadAtOpen: 0, silent: true }));
    }, [chat.offline, dispatch, store]);

    useEffect(() => {
        if (!roomId || !memberKey) return;
        void dispatch(refreshPresence(currentUserId));
        const timer = window.setInterval(() => void dispatch(refreshPresence(currentUserId)), PRESENCE_REFRESH_MS);
        return () => window.clearInterval(timer);
    }, [roomId, memberKey, currentUserId, dispatch]);

    const conversationData = useMemo(
        () => withPresence(chat.conversation, chat.presence),
        [chat.conversation, chat.presence],
    );

    const selectConversation = (id: string) => {
        dispatch(roomSelected(id));
        if (id === activeId) {
            void markConversationRead(id);
            dispatch(roomRead(id));
        }
    };

    const send = async (text: string, options?: SendMessageOptions): Promise<boolean> => {
        const result = await dispatch(sendRoomMessage({ text, options }));
        return sendRoomMessage.fulfilled.match(result);
    };

    const forward = async (target: ForwardTarget, message: UserMessage) => {
        const result = await dispatch(forwardToTarget({ target, message }));
        if (forwardToTarget.rejected.match(result)) throw new Error(result.payload ?? GENERIC_ERROR);
    };

    const createNewRoom = async (name: string) => {
        const result = await dispatch(createNewRoomThunk(name));
        if (createNewRoomThunk.rejected.match(result)) throw new Error(result.payload ?? GENERIC_ERROR);
    };

    const joinExistingRoom = async (name: string) => {
        const result = await dispatch(joinExistingRoomThunk(name));
        if (joinExistingRoomThunk.rejected.match(result)) throw new Error(result.payload ?? GENERIC_ERROR);
    };

    return {
        summaries: {
            status: toViewStatus(chat.summariesStatus),
            retry: () => void dispatch(fetchSummaries({ silent: false })),
            items: chat.summaries,
        },
        conversation: {
            status: toViewStatus(chat.conversationStatus),
            retry: () => {
                if (activeId) void dispatch(fetchConversation({ roomId: activeId, unreadAtOpen: 0 }));
            },
            data: conversationData,
        },
        activeId,
        loadingOlder: chat.loadingOlder,
        notice: chat.notice,
        offline: chat.offline,
        actions: {
            selectConversation,
            send,
            forward,
            loadOlder: () => void dispatch(fetchOlderMessages()),
            markUnread: (id: string) => void dispatch(markRoomUnread(id)),
            toggleArchive: (id: string) => void dispatch(toggleRoomArchive(id)),
            toggleMuted: (muted: boolean) => void dispatch(setRoomMuted(muted)),
            createNewRoom,
            joinExistingRoom,
            leaveRoom: (id: string) => void dispatch(leaveRoomThunk(id)),
            dismissNotice: () => dispatch(noticeDismissed()),
        },
    };
};
