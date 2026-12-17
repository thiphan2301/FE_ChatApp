import { useEffect } from 'react';
import { wsService } from '../services/websocketService';
import { useAppDispatch, useAppSelector, useAppStore } from '../store/hooks';
import {
    chatTargetSet,
    hideDirectChat,
    initDirectChat,
    loadOlderDirectMessages,
    openDirectChat,
    receiveDirectMessage,
    recordForwardedMessage,
    sendDirectMessage,
    sendErrorSet,
    sendFailed,
} from '../store/slices/directChatSlice';
import type { ForwardTarget } from '../types';
import type { DirectChat } from '../types/directChat';

export const useDirectChat = (initialTarget: string | null) => {
    const dispatch = useAppDispatch();
    const store = useAppStore();
    const state = useAppSelector((root) => root.directChat);

    useEffect(() => {
        if (initialTarget) dispatch(chatTargetSet(initialTarget));
        void dispatch(initDirectChat());
    }, [dispatch, initialTarget]);

    // Tin nhắn server đẩy xuống (không phải phản hồi cho một yêu cầu cụ thể).
    useEffect(
        () =>
            wsService.addListener((response) => {
                if (response.event !== 'SEND_CHAT') return;
                if (response.status === 'success') {
                    if (response.data) dispatch(receiveDirectMessage(response.data));
                } else {
                    dispatch(sendFailed(response.mes));
                }
            }),
        [dispatch],
    );

    const send = async (wireText: string): Promise<boolean> => {
        const chat = store.getState().directChat.selectedChat;
        if (!chat) return false;
        const result = await dispatch(sendDirectMessage({ chat, wireText }));
        return sendDirectMessage.fulfilled.match(result);
    };

    return {
        chatList: state.chatList,
        listStatus: state.listStatus,
        selectedChat: state.selectedChat,
        messages: state.messages,
        hasMore: state.hasMore,
        loadingOlder: state.loadingOlder,
        onlineUsers: state.onlineUsers,
        sendError: state.sendError,
        actions: {
            selectChat: (chat: DirectChat) => void dispatch(openDirectChat(chat)),
            hideChat: (chat: DirectChat) => dispatch(hideDirectChat(chat)),
            loadOlder: () => dispatch(loadOlderDirectMessages()),
            send,
            setSendError: (message: string | null) => dispatch(sendErrorSet(message)),
            recordForwarded: (target: ForwardTarget, wireText: string) =>
                dispatch(recordForwardedMessage(target, wireText)),
        },
    };
};
