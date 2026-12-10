/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useCallback, useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { UserAvatar } from '../components/common/UserAvatar';
import { AttachmentDraftBanner, AttachmentMessage, VoiceRecordingBanner } from '../components/chat/AttachmentParts';
import { useVoiceRecorder } from '../hooks/useVoiceRecorder';
import { CopyMessageButton } from '../components/chat/MessageList';
import { EmojiPicker } from '../components/chat/EmojiPicker';
import { ForwardDialog } from '../components/chat/ForwardDialog';
import { ImageDraftBanner, ImagePreviewModal } from '../components/chat/ImagePreviewModal';
import { ReplyBanner, ReplyQuote } from '../components/chat/ReplyParts';
import type { Attachment, ForwardTarget, ReplyReference } from '../types';
import { wsService, type ServerResponse } from '../services/websocketService';
import { getHiddenChats, hideChat, showChat } from '../utils/hiddenChats';
import { normalizeText, parseDateTime } from '../utils/helpers';
import {
    ATTACHMENT_ACCEPT_TYPES,
    ATTACHMENT_CONFIG_ERROR,
    extractClipboardImage,
    hasAttachmentUploadConfig,
    IMAGE_ACCEPT_TYPES,
    uploadAttachmentFile,
    uploadImageFile,
} from '../utils/imageCompress';
import { createReplyReference, decodeMessagePayload, encodeMessagePayload } from '../utils/messageCodec';
import {
    forwardMessage,
    getDirectUnreadCounts,
    markDirectChatRead,
    markDirectChatUnread,
    setActiveDirectChat,
    subscribeChatEvents,
} from '../services/chatService';

export default function Chat() {
    const location = useLocation();
    const routeState = location.state;
    const initialChatTarget =
        typeof routeState === 'object' &&
        routeState !== null &&
        'chatWith' in routeState &&
        typeof routeState.chatWith === 'string'
            ? routeState.chatWith
            : null;
    const chatTargetRef = useRef(initialChatTarget);
    const [chatList, setChatList] = useState<any[]>([]);
    const [selectedChat, setSelectedChat] = useState<any | null>(null);
    const selectedChatRef = useRef<any | null>(null);
    const [messages, setMessages] = useState<any[]>([]);
    const [inputText, setInputText] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [messageSearchOpen, setMessageSearchOpen] = useState(false);
    const [messageSearchQuery, setMessageSearchQuery] = useState('');
    const [currentPage, setCurrentPage] = useState(1);
    const currentPageRef = useRef(currentPage);
    const [hasMore, setHasMore] = useState(true);
    const [onlineUsers, setOnlineUsers] = useState<Record<string, boolean>>({});
    const [openMenuFor, setOpenMenuFor] = useState<string | null>(null);
    const [replyTo, setReplyTo] = useState<ReplyReference | null>(null);
    const [forwardMsg, setForwardMsg] = useState<{
        text: string;
        sender: string;
        imageUrl?: string;
        attachment?: Attachment;
    } | null>(null);
    const [directUnreadMap, setDirectUnreadMap] = useState<Record<string, number>>(getDirectUnreadCounts);
    const [draftImage, setDraftImage] = useState<string | null>(null);
    const [draftAttachment, setDraftAttachment] = useState<Attachment | null>(null);
    const [uploadingKind, setUploadingKind] = useState<'image' | 'file' | null>(null);
    const uploadingMedia = uploadingKind !== null;
    const [previewImage, setPreviewImage] = useState<{ url: string; caption?: string } | null>(null);
    const [jumpHighlightId, setJumpHighlightId] = useState<string | null>(null);
    const [sendError, setSendError] = useState<string | null>(null);
    const [, setIsLoading] = useState(true);

    const chatContainerRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const attachmentInputRef = useRef<HTMLInputElement | null>(null);
    const jumpTimerRef = useRef<number | null>(null);
    const localCounterRef = useRef(0);
    const pendingSendsRef = useRef<{ to: string; mes: string; localId: string; expiresAt: number }[]>([]);
    const chatSelectionRef = useRef(0);
    const activeHistoryRequestRef = useRef<{ chat: any; page: number; selection: number } | null>(null);
    const queuedHistoryRequestsRef = useRef<{ chat: any; page: number; selection: number }[]>([]);
    const lastMessageKeyRef = useRef<string | null>(null);

    const getChatMessageId = (msg: any, index: number): string =>
        msg.id !== undefined && msg.id !== null ? String(msg.id) : (msg._localId || `msg-${index}`);

    const sortMessagesByTime = (items: any[]): any[] => {
        const timestamps = items.map((message) =>
            typeof message.createAt === 'string' ? parseDateTime(message.createAt).getTime() : Number.NaN,
        );
        if (timestamps.some((timestamp) => !Number.isFinite(timestamp))) return items;

        return items
            .map((message, index) => ({ message, index, timestamp: timestamps[index] }))
            .sort((first, second) => first.timestamp - second.timestamp || first.index - second.index)
            .map(({ message }) => message);
    };

    // hàm nhảy xuống dưới cùng cuôc trò truyện
    const scrollToBottomInstant = () => {
        if (chatContainerRef.current) {
            chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
        }
    };

    // theo dõi khi đổi đoạn chat hoặc khi có tín nhắn mới
    useEffect(() => {
        const lastMsg = messages[messages.length - 1];
        const nextKey = lastMsg ? `${selectedChat?.name ?? ''}:${getChatMessageId(lastMsg, messages.length - 1)}` : null;
        if (nextKey && nextKey !== lastMessageKeyRef.current) {
            lastMessageKeyRef.current = nextKey;
            requestAnimationFrame(() => {
                scrollToBottomInstant();
            });
        } else if (!nextKey) {
            lastMessageKeyRef.current = null;
        }
    }, [messages, selectedChat]);

    useEffect(() => () => {
        if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
    }, []);

    const sendHistoryRequest = useCallback((request: { chat: any; page: number; selection: number }) => {
        activeHistoryRequestRef.current = request;
        const event = request.chat.type === 1 ? 'GET_ROOM_CHAT_MES' : 'GET_PEOPLE_CHAT_MES';
        wsService.sendMessage(event, { name: request.chat.name, page: request.page });
    }, []);

    const fetchMessagesForChat = useCallback((chat: any, page: number = 1) => {
        const request = { chat, page, selection: chatSelectionRef.current };
        const activeRequest = activeHistoryRequestRef.current;

        if (activeRequest) {
            queuedHistoryRequestsRef.current = queuedHistoryRequestsRef.current.filter(
                (queued) =>
                    queued.chat.name === chat.name &&
                    queued.chat.type === chat.type &&
                    queued.selection === request.selection,
            );
            queuedHistoryRequestsRef.current.push(request);
        } else {
            sendHistoryRequest(request);
        }

        // Kiểm tra online nếu là chat 1-1
        if (chat.type === 0) {
            wsService.sendMessage('CHECK_USER_ONLINE', { user: chat.name });
        }
    }, [sendHistoryRequest]);

    // Hàm load thêm tin nhắn cũ
    const handleLoadMore = () => {
        if (selectedChat && hasMore) {
            const nextPage = currentPage + 1;
            setCurrentPage(nextPage);
            currentPageRef.current = nextPage;
            fetchMessagesForChat(selectedChat, nextPage);
        }
    };


    // Lắng nghe dữ liệu trả về từ WebSocket Server
    useEffect(() => {
        // connect ws thành công rồi mới lấy danh sách (để tránh bị trống danh sách)
        wsService.onOpen(() => {
            wsService.sendMessage('GET_USER_LIST', {});
        });

        const removeListener = wsService.addListener((response: ServerResponse) => {
            if (response.event === 'GET_PEOPLE_CHAT_MES' || response.event === 'GET_ROOM_CHAT_MES') {
                const request = activeHistoryRequestRef.current;
                const expectedEvent =
                    request?.chat.type === 1 ? 'GET_ROOM_CHAT_MES' : 'GET_PEOPLE_CHAT_MES';

                if (!request || response.event !== expectedEvent) return;

                activeHistoryRequestRef.current = null;
                const activeChat = selectedChatRef.current;
                const isCurrentChat =
                    activeChat?.name === request.chat.name &&
                    activeChat?.type === request.chat.type &&
                    chatSelectionRef.current === request.selection;

                if (response.status === 'success' && isCurrentChat) {
                    let msgData = response.data;
                    if (msgData && typeof msgData === 'object' && 'chatMess' in msgData) {
                        msgData = (msgData as any).chatMess;
                    }

                    const newMessages = sortMessagesByTime(Array.isArray(msgData) ? msgData : []);
                    if (request.page === 1) {
                        setMessages(newMessages);
                    } else {
                        setMessages((prev) => [...newMessages, ...prev]);
                    }

                    setHasMore(newMessages.length >= 50);
                }

                const nextRequest = queuedHistoryRequestsRef.current.shift();
                if (nextRequest) sendHistoryRequest(nextRequest);
                return;
            }

            if (response.status === 'success') {
                if (response.event === 'GET_USER_LIST') {
                    // ktra dl an toàn tránh lỗi
                    const list = Array.isArray(response.data) ? response.data : [];
                    const targetUsername = chatTargetRef.current;
                    const hiddenNames = getHiddenChats();

                    if (targetUsername) {
                        showChat(targetUsername);
                        hiddenNames.delete(targetUsername.toLowerCase());
                    }

                    const visibleList = list.filter(
                        (chat: any) =>
                            chat.type === 0 &&
                            typeof chat.name === 'string' &&
                            !hiddenNames.has(chat.name.toLowerCase()),
                    );
                    const targetIsListed = visibleList.some(
                        (chat: any) =>
                            chat.type === 0 &&
                            typeof chat.name === 'string' &&
                            chat.name.toLowerCase() === targetUsername?.toLowerCase(),
                    );
                    const displayList =
                        targetUsername && !targetIsListed
                            ? [{ name: targetUsername, type: 0 }, ...visibleList]
                            : visibleList;

                    setChatList(displayList);
                    //tắt trạng thái loading
                    setIsLoading(false);

                    // Ưu tiên người dùng được chuyển đến từ trang tìm kiếm.
                    if (!selectedChatRef.current) {
                        const targetChat = targetUsername
                            ? displayList.find(
                                (chat: any) =>
                                    chat.type === 0 &&
                                    typeof chat.name === 'string' &&
                                    chat.name.toLocaleLowerCase() === targetUsername.toLocaleLowerCase(),
                            ) ?? { name: targetUsername, type: 0 }
                            : displayList[0];

                        if (targetChat) {
                            chatSelectionRef.current += 1;
                            setSelectedChat(targetChat);
                            selectedChatRef.current = targetChat;
                            fetchMessagesForChat(targetChat);
                            chatTargetRef.current = null;
                        }
                    }
                } else if (response.event === 'SEND_CHAT') {
                    if (response.data) {
                        const raw = response.data;
                        const senderName = raw.name || raw.from || '';
                        const currentUser = localStorage.getItem('username') || '';
                        const now = Date.now();
                        pendingSendsRef.current = pendingSendsRef.current.filter((item) => item.expiresAt > now);
                        if (senderName === currentUser) {
                            const matchedIndex = pendingSendsRef.current.findIndex(
                                (item) => item.to === (raw.to || '') && item.mes === raw.mes,
                            );
                            if (matchedIndex !== -1) {
                                pendingSendsRef.current.splice(matchedIndex, 1);
                                return;
                            }
                        }
                        const active = selectedChatRef.current;
                        const belongsToActive =
                            active &&
                            ((raw.type === 1 && active.type === 1 && raw.to === active.name) ||
                                (raw.type !== 1 &&
                                    active.type === 0 &&
                                    (senderName === active.name || raw.to === active.name)));
                        if (belongsToActive) {
                            setMessages((prev) => [...prev, raw]);
                        }
                        if (senderName) {
                            setOnlineUsers(prev => ({ ...prev, [senderName]: true }));
                        }
                        if (raw.type !== 1) {
                            const currentUser = localStorage.getItem('username') || '';
                            const partnerName =
                                senderName && senderName !== currentUser
                                    ? senderName
                                    : typeof raw.to === 'string' && raw.to !== currentUser
                                        ? raw.to
                                        : null;
                            if (partnerName) {
                                showChat(partnerName);
                                setChatList((current) => {
                                    const existing = current.find(
                                        (chat) =>
                                            chat.type === 0 &&
                                            typeof chat.name === 'string' &&
                                            chat.name.toLowerCase() === partnerName.toLowerCase(),
                                    );
                                    if (existing) {
                                        return [
                                            existing,
                                            ...current.filter(
                                                (chat) =>
                                                    chat.type !== 0 ||
                                                    typeof chat.name !== 'string' ||
                                                    chat.name.toLowerCase() !== partnerName.toLowerCase(),
                                            ),
                                        ];
                                    }
                                    return [{ name: partnerName, type: 0, actionTime: raw.createAt || '' }, ...current];
                                });
                            }
                        }
                    }
                } else if (response.event === 'CHECK_USER_ONLINE') {
                    if (response.data) {
                        setOnlineUsers(prev => ({
                            ...prev,
                            [selectedChatRef.current?.name]: response.data.status
                        }));
                    }
                }
            } else if (response.event === 'SEND_CHAT') {
                const failed = pendingSendsRef.current.shift();
                if (failed) {
                    setMessages((prev) => prev.filter((item) => item._localId !== failed.localId));
                    if (selectedChatRef.current?.name === failed.to) {
                        setSendError(response.mes || 'Không gửi được tin nhắn. Vui lòng thử lại.');
                    }
                }
            }
        });

        return () => {
            removeListener();
        };
    }, [fetchMessagesForChat, sendHistoryRequest]);

    const attachImageFile = async (file: File) => {
        setSendError(null);
        setUploadingKind('image');
        try {
            const uploadedUrl = await uploadImageFile(file);
            setDraftImage(uploadedUrl);
            inputRef.current?.focus();
        } catch (error) {
            setSendError(error instanceof Error ? error.message : 'Không thể tải hình ảnh.');
        } finally {
            setUploadingKind(null);
        }
    };

    const attachDocumentFile = async (file: File) => {
        if (file.type.startsWith('image/')) {
            await attachImageFile(file);
            return;
        }
        setSendError(null);
        setUploadingKind('file');
        try {
            const uploaded = await uploadAttachmentFile(file);
            setDraftAttachment(uploaded);
            inputRef.current?.focus();
        } catch (error) {
            setSendError(error instanceof Error ? error.message : 'Không thể tải tệp lên.');
        } finally {
            setUploadingKind(null);
        }
    };

    const voice = useVoiceRecorder({
        onRecorded: attachDocumentFile,
        onError: setSendError,
    });

    useEffect(
        () =>
            subscribeChatEvents((event) => {
                if (event.type === 'unread') {
                    setDirectUnreadMap(getDirectUnreadCounts());
                }
            }),
        [],
    );

    const activeDirectName = selectedChat?.type === 0 && typeof selectedChat.name === 'string' ? selectedChat.name : null;

    useEffect(() => {
        setActiveDirectChat(activeDirectName);
        if (activeDirectName && !document.hidden) {
            markDirectChatRead(activeDirectName);
        }

        const handleVisibilityChange = () => {
            if (!document.hidden && activeDirectName) {
                markDirectChatRead(activeDirectName);
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            setActiveDirectChat(null);
        };
    }, [activeDirectName]);

    // Khi bấm chọn một cuộc trò chuyện trong danh sách
    const handleSelectChat = (chat: any) => {
        setOpenMenuFor(null);
        chatSelectionRef.current += 1;
        setMessageSearchOpen(false);
        setMessageSearchQuery('');
        setReplyTo(null);
        setDraftImage(null);
        setDraftAttachment(null);
        if (voice.recording) voice.cancelRecording();
        setSendError(null);
        setSelectedChat(chat);
        selectedChatRef.current = chat;
        if (chat.type === 0 && typeof chat.name === 'string') {
            markDirectChatRead(chat.name);
        }
        // Reset phân trang
        setCurrentPage(1);
        currentPageRef.current = 1;
        setHasMore(true);
        //xóa tạm tin nhắn cũ khi đổi chat
        setMessages([]);
        fetchMessagesForChat(chat, 1);
    };

    const handleHideChat = (chat: any) => {
        if (chat.type !== 0) return;

        hideChat(chat.name);
        setChatList((current) =>
            current.filter(
                (item) =>
                    item.type !== 0 ||
                    typeof item.name !== 'string' ||
                    item.name.toLowerCase() !== chat.name.toLowerCase(),
            ),
        );
        setOpenMenuFor(null);

        if (selectedChatRef.current?.name.toLowerCase() === chat.name.toLowerCase()) {
            chatSelectionRef.current += 1;
            selectedChatRef.current = null;
            setSelectedChat(null);
            setMessages([]);
            setMessageSearchOpen(false);
            setMessageSearchQuery('');
            setCurrentPage(1);
            currentPageRef.current = 1;
            setHasMore(true);
        }
    };


    const jumpToMessage = (messageId: string) => {
        const element = chatContainerRef.current?.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`);
        if (!element) return;
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setJumpHighlightId(messageId);
        if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
        jumpTimerRef.current = window.setTimeout(() => setJumpHighlightId(null), 1500);
    };

    const appendOptimisticMessage = (targetName: string, wireText: string) => {
        localCounterRef.current += 1;
        const localId = `local-${Date.now()}-${localCounterRef.current}`;
        pendingSendsRef.current.push({
            to: targetName,
            mes: wireText,
            localId,
            expiresAt: Date.now() + 10000,
        });
        const myUsername = localStorage.getItem('username') || 'Unknown';
        setMessages((prev) => [
            ...prev,
            {
                _localId: localId,
                name: myUsername,
                mes: wireText,
                createAt: new Date().toLocaleDateString() + ' ' + new Date().toLocaleTimeString(),
            },
        ]);
    };

    // Gửi tin nhắn thật lên server
    const handleSendMessage = (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = inputText.trim();
        if ((!trimmed && !draftImage && !draftAttachment) || !selectedChat || uploadingMedia || voice.recording) return;
        if (!wsService.isConnected()) {
            setSendError('Mất kết nối tới máy chủ. Tin nhắn chưa được gửi; vui lòng thử lại.');
            return;
        }

        const wireText = encodeMessagePayload(trimmed, {
            ...(replyTo ? { replyTo } : {}),
            ...(draftImage ? { imageUrl: draftImage } : {}),
            ...(draftAttachment ? { attachment: draftAttachment } : {}),
        });
        wsService.sendMessage('SEND_CHAT', {
            type: selectedChat.type === 1 ? 'room' : 'people',
            to: selectedChat.name,
            mes: wireText,
        });
        appendOptimisticMessage(selectedChat.name, wireText);

        setInputText('');
        setReplyTo(null);
        setDraftImage(null);
        setDraftAttachment(null);
        if (voice.recording) voice.cancelRecording();
        setSendError(null);
    };

    const normalizedSearchQuery = normalizeText(searchQuery);
    const filteredChatList = chatList.filter(
        (chat) =>
            typeof chat.name === 'string' &&
            normalizeText(chat.name).includes(normalizedSearchQuery),
    );
    const normalizedMessageSearchQuery = normalizeText(messageSearchQuery);
    const filteredMessages = messages
        .map((message, index) => ({
            message,
            index,
            text: decodeMessagePayload(String(message.mes ?? message.text ?? '')).text,
        }))
        .filter(({ text }) => normalizeText(text).includes(normalizedMessageSearchQuery));

    return (
        <div className="ui-isolated flex flex-1 h-full bg-cream text-ink">
            {/* Col 1: Danh sách tin nhắn */}
            <div className="w-80 bg-surface border-r border-line flex flex-col h-full shrink-0">
                <div className="p-4 flex items-center justify-between border-b border-line">
                    <h2 className="text-xl font-bold text-ink">Tin nhắn</h2>
                </div>

                <div className="p-3">
                    <div className="flex items-center bg-paper border border-line px-3 py-2 rounded-xl text-sm text-slate focus-within:border-forest-soft">
                        <i className="fa-solid fa-magnifying-glass mr-2 text-mist"></i>
                        <input
                            type="search"
                            value={searchQuery}
                            onChange={(event) => setSearchQuery(event.target.value)}
                            placeholder="Tìm theo tên người dùng"
                            aria-label="Tìm cuộc trò chuyện theo tên người dùng"
                            className="bg-transparent border-none outline-none w-full text-xs text-ink placeholder:text-mist"
                        />
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto divide-y divide-line">
                    {filteredChatList.map((chat, idx) => {
                        const isActive = selectedChat?.name === chat.name;
                        const unreadCount =
                            typeof chat.name === 'string' ? (directUnreadMap[chat.name.toLowerCase()] ?? 0) : 0;
                        return (
                            <div
                                key={`${chat.type}-${chat.name}-${idx}`}
                                onClick={() => handleSelectChat(chat)}
                                className={`relative p-3 ${chat.type === 0 ? 'pr-12' : ''} flex items-center gap-3 cursor-pointer transition ${
                                    isActive ? 'bg-sage' : 'hover:bg-paper'
                                }`}
                            >
                                <UserAvatar name={chat.name} online={onlineUsers[chat.name] ?? false} size="md" />

                                <div className="flex-1 min-w-0 grid grid-cols-[1fr_auto] gap-x-2 items-center text-left">
                                    <h4 className="text-sm font-semibold text-ink truncate">{chat.name}</h4>
                                    <span className="text-[10px] text-mist shrink-0">{chat.actionTime || ''}</span>
                                    <p className={`text-xs truncate mt-0.5 ${unreadCount > 0 ? 'font-medium text-ink' : 'text-slate'}`}>
                                        {chat.type === 1 ? 'Phòng chat nhóm' : 'Trò chuyện cá nhân'}
                                    </p>
                                    {unreadCount > 0 && (
                                        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-forest-soft px-1 text-[10px] font-semibold text-white">
                                            {unreadCount > 99 ? '99+' : unreadCount}
                                        </span>
                                    )}
                                </div>
                                {chat.type === 0 && (
                                    <>
                                        <button
                                            type="button"
                                            aria-label={`Tùy chọn ${chat.name}`}
                                            aria-expanded={openMenuFor === chat.name}
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                setOpenMenuFor((current) =>
                                                    current === chat.name ? null : chat.name,
                                                );
                                            }}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate hover:bg-paper"
                                        >
                                            <i className="fa-solid fa-ellipsis" aria-hidden="true"></i>
                                        </button>
                                        {openMenuFor === chat.name && (
                                            <div
                                                role="menu"
                                                className="absolute right-2 top-12 z-10 rounded-lg border border-line bg-surface py-1 shadow-lg"
                                            >
                                                <button
                                                    type="button"
                                                    role="menuitem"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        setOpenMenuFor(null);
                                                        if (typeof chat.name === 'string') {
                                                            markDirectChatUnread(chat.name);
                                                        }
                                                    }}
                                                    className="block w-full whitespace-nowrap px-4 py-2 text-left text-sm text-ink hover:bg-paper"
                                                >
                                                    Đánh dấu chưa đọc
                                                </button>
                                                <button
                                                    type="button"
                                                    role="menuitem"
                                                    onClick={(event) => {
                                                        event.stopPropagation();
                                                        handleHideChat(chat);
                                                    }}
                                                    className="block w-full whitespace-nowrap px-4 py-2 text-left text-sm text-ink hover:bg-paper"
                                                >
                                                    Xóa khỏi danh sách
                                                </button>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        );
                    })}
                    {filteredChatList.length === 0 && (
                        <p className="p-4 text-center text-xs text-mist">
                            {chatList.length === 0
                                ? 'Chưa có cuộc trò chuyện nào.'
                                : 'Không tìm thấy tên người dùng phù hợp.'}
                        </p>
                    )}
                </div>
            </div>

            {/* Col 2: Khung chat chi tiết */}
            <div className="flex-1 flex flex-col h-full bg-paper">
                {selectedChat ? (
                    <>
                        <div className="px-6 py-3.5 bg-surface border-b border-line flex items-center justify-between shrink-0">
                            <div className="flex items-center gap-3">
                                <UserAvatar name={selectedChat.name} online={onlineUsers[selectedChat.name] ?? false} size="sm" />
                                <div>
                                    <h3 className="text-sm font-bold text-ink">{selectedChat.name}</h3>
                                    <p className={`text-[11px] font-medium ${onlineUsers[selectedChat.name] ? 'text-emerald-600 dark:text-emerald-400' : 'text-mist'}`}>
                                        {onlineUsers[selectedChat.name] ? 'Đang hoạt động' : 'Ngoại tuyến'}
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-4 text-mist text-sm">
                                <button
                                    type="button"
                                    aria-label={messageSearchOpen ? 'Đóng tìm kiếm hội thoại' : 'Tìm trong hội thoại'}
                                    aria-expanded={messageSearchOpen}
                                    onClick={() => {
                                        if (messageSearchOpen) {
                                            setMessageSearchOpen(false);
                                            setMessageSearchQuery('');
                                        } else {
                                            setMessageSearchOpen(true);
                                        }
                                    }}
                                    className="hover:text-ink cursor-pointer"
                                >
                                    <i className="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
                                </button>
                            </div>
                        </div>

                        {messageSearchOpen && (
                            <div className="flex items-center gap-2 border-b border-line bg-surface px-6 py-3">
                                <i className="fa-solid fa-magnifying-glass text-xs text-mist" aria-hidden="true"></i>
                                <input
                                    type="search"
                                    value={messageSearchQuery}
                                    onChange={(event) => setMessageSearchQuery(event.target.value)}
                                    placeholder="Tìm trong hội thoại"
                                    aria-label="Tìm nội dung tin nhắn"
                                    autoFocus
                                    className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-mist"
                                />
                                <button
                                    type="button"
                                    aria-label="Đóng tìm kiếm"
                                    onClick={() => {
                                        setMessageSearchOpen(false);
                                        setMessageSearchQuery('');
                                    }}
                                    className="text-mist hover:text-ink"
                                >
                                    <i className="fa-solid fa-xmark" aria-hidden="true"></i>
                                </button>
                            </div>
                        )}

                        <div ref={chatContainerRef} className="flex-1 p-6 overflow-y-auto space-y-4">
                            {hasMore && messages.length >= 50 && (
                                <div className="flex justify-center mb-4">
                                    <button
                                        onClick={handleLoadMore}
                                        className="text-xs text-forest-soft hover:underline cursor-pointer"
                                    >
                                        Xem tin nhắn cũ hơn
                                    </button>
                                </div>
                            )}
                            {filteredMessages.map(({ message: msg, index }) => {
                                const msgId = getChatMessageId(msg, index);
                                const senderName = msg.name || msg.from || '';
                                const currentLoggedInUser = localStorage.getItem('username') || 'Unknown';
                                const isMe = senderName === currentLoggedInUser;
                                const decoded = decodeMessagePayload(String(msg.mes || msg.text || ''));
                                const isHighlighted = msgId === jumpHighlightId;

                                return (
                                    <div key={msgId} data-message-id={msgId} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                                        <div className={`group/bubble flex max-w-md items-center gap-1.5 ${isMe ? 'flex-row-reverse' : ''}`}>
                                            <div className={`min-w-0 p-3 rounded-2xl text-sm shadow-sm border transition ${
                                                isMe
                                                    ? 'bg-sage border-sage-line text-left'
                                                    : 'bg-surface border-line text-left'
                                            } ${isHighlighted ? 'ring-2 ring-forest-soft' : ''}`}>
                                                <span className="text-[10px] font-bold text-slate block mb-0.5">{senderName}</span>
                                                {decoded.forwardedFrom && (
                                                    <p className="flex items-center gap-1.5 text-[11px] italic text-mist">
                                                        <i className="fa-solid fa-share text-[10px]" aria-hidden="true"></i>
                                                        <span>Đã chuyển tiếp từ {decoded.forwardedFrom}</span>
                                                    </p>
                                                )}
                                                {decoded.replyTo && (
                                                    <div className="mb-1.5">
                                                        <ReplyQuote replyTo={decoded.replyTo} onJump={jumpToMessage} />
                                                    </div>
                                                )}
                                                {decoded.imageUrl && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setPreviewImage({ url: decoded.imageUrl!, caption: decoded.text || undefined })}
                                                        className="mb-1.5 block overflow-hidden rounded-xl"
                                                    >
                                                        <img
                                                            src={decoded.imageUrl}
                                                            alt={decoded.text || 'Hình ảnh đã gửi'}
                                                            className="max-h-60 max-w-60 rounded-xl object-cover transition hover:opacity-95"
                                                            loading="lazy"
                                                        />
                                                    </button>
                                                )}
                                                {decoded.attachment && (
                                                    <div className="mb-1.5">
                                                        <AttachmentMessage attachment={decoded.attachment} />
                                                    </div>
                                                )}
                                                {decoded.text && <p className="whitespace-pre-line break-words text-ink">{decoded.text}</p>}
                                            </div>
                                            <div className={`flex shrink-0 items-center gap-0.5 ${isMe ? 'flex-row-reverse' : ''}`}>
                                                <button
                                                    type="button"
                                                    aria-label="Trả lời tin nhắn"
                                                    title="Trả lời tin nhắn"
                                                    onClick={() => {
                                                        setReplyTo(
                                                            createReplyReference(
                                                                senderName || 'Người dùng',
                                                                decoded.text,
                                                                msgId,
                                                                Boolean(decoded.imageUrl),
                                                                decoded.attachment,
                                                            ),
                                                        );
                                                        inputRef.current?.focus();
                                                    }}
                                                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs text-mist opacity-0 transition hover:bg-surface hover:text-forest-soft focus:opacity-100 group-hover/bubble:opacity-100"
                                                >
                                                    <i className="fa-solid fa-reply" aria-hidden="true"></i>
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-label="Chuyển tiếp tin nhắn"
                                                    title="Chuyển tiếp tin nhắn"
                                                    onClick={() =>
                                                        setForwardMsg({
                                                            text: decoded.text,
                                                            sender: decoded.forwardedFrom || senderName,
                                                            imageUrl: decoded.imageUrl,
                                                            attachment: decoded.attachment,
                                                        })
                                                    }
                                                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs text-mist opacity-0 transition hover:bg-surface hover:text-forest-soft focus:opacity-100 group-hover/bubble:opacity-100"
                                                >
                                                    <i className="fa-solid fa-share" aria-hidden="true"></i>
                                                </button>
                                                {decoded.text && <CopyMessageButton text={decoded.text} />}
                                            </div>
                                        </div>
                                        <span className="text-[10px] text-mist mt-1">{msg.createAt || ''}</span>
                                    </div>
                                );
                            })}
                            {normalizedMessageSearchQuery && filteredMessages.length === 0 && (
                                <p className="text-center text-sm text-slate">
                                    Không tìm thấy tin nhắn phù hợp trong các tin nhắn đã tải.
                                </p>
                            )}
                        </div>

                        {sendError && (
                            <div role="alert" className="mx-4 mt-2 flex items-center justify-between gap-2 rounded-xl bg-danger-soft px-3 py-2 text-xs text-danger">
                                <span>{sendError}</span>
                                <button type="button" onClick={() => setSendError(null)} aria-label="Đóng thông báo">
                                    <i className="fa-solid fa-xmark" aria-hidden="true"></i>
                                </button>
                            </div>
                        )}

                        <form onSubmit={handleSendMessage} className="p-4 bg-surface border-t border-line">
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept={IMAGE_ACCEPT_TYPES}
                                onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    event.target.value = '';
                                    if (file) void attachImageFile(file);
                                }}
                                className="hidden"
                            />
                            <input
                                ref={attachmentInputRef}
                                type="file"
                                accept={ATTACHMENT_ACCEPT_TYPES}
                                onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    event.target.value = '';
                                    if (file) void attachDocumentFile(file);
                                }}
                                className="hidden"
                            />
                            {uploadingMedia && (
                                <p role="status" className="mb-2 flex items-center gap-2 rounded-xl bg-paper px-3 py-2 text-xs text-slate">
                                    <i className="fa-solid fa-circle-notch fa-spin text-forest-soft" aria-hidden="true"></i>
                                    <span>{uploadingKind === 'image' ? 'Đang tải ảnh lên...' : 'Đang tải tệp lên...'}</span>
                                </p>
                            )}
                            {voice.recording && (
                                <VoiceRecordingBanner
                                    elapsedSeconds={voice.elapsedSeconds}
                                    onCancel={voice.cancelRecording}
                                    onFinish={voice.stopRecording}
                                />
                            )}
                            {draftImage && <ImageDraftBanner imageUrl={draftImage} onRemove={() => setDraftImage(null)} />}
                            {draftAttachment && (
                                <AttachmentDraftBanner
                                    attachment={draftAttachment}
                                    onRemove={() => setDraftAttachment(null)}
                                />
                            )}
                            {replyTo && <ReplyBanner replyTo={replyTo} onCancel={() => setReplyTo(null)} />}
                            <div className="flex items-center bg-paper border border-line px-4 py-2.5 rounded-2xl gap-2.5 focus-within:border-forest-soft">
                                <input
                                    ref={inputRef}
                                    type="text"
                                    value={inputText}
                                    onChange={(e) => setInputText(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Escape' && replyTo) {
                                            e.preventDefault();
                                            setReplyTo(null);
                                        }
                                    }}
                                    onPaste={(event) => {
                                        const file = extractClipboardImage(event.clipboardData?.items);
                                        if (!file) return;
                                        event.preventDefault();
                                        void attachImageFile(file);
                                    }}
                                    placeholder="Nhắn gì đó nhé..."
                                    className="flex-1 bg-transparent border-none outline-none text-sm text-ink placeholder:text-mist"
                                />
                                <EmojiPicker
                                    onSelect={(emoji) => {
                                        const input = inputRef.current;
                                        const start = input?.selectionStart ?? inputText.length;
                                        const end = input?.selectionEnd ?? inputText.length;
                                        const nextText = `${inputText.slice(0, start)}${emoji}${inputText.slice(end)}`;
                                        setInputText(nextText);
                                        requestAnimationFrame(() => {
                                            input?.focus();
                                            input?.setSelectionRange(start + emoji.length, start + emoji.length);
                                        });
                                    }}
                                />
                                <button
                                    type="button"
                                    aria-label="Gửi hình ảnh"
                                    title="Gửi hình ảnh"
                                    disabled={uploadingMedia || voice.recording}
                                    onClick={() => fileInputRef.current?.click()}
                                    className="text-slate hover:text-forest-soft disabled:opacity-50 cursor-pointer"
                                >
                                    <i className="fa-regular fa-image"></i>
                                </button>
                                <button
                                    type="button"
                                    aria-label="Đính kèm tệp"
                                    title="Đính kèm tệp"
                                    disabled={uploadingMedia || voice.recording}
                                    onClick={() => {
                                        if (!hasAttachmentUploadConfig()) {
                                            setSendError(ATTACHMENT_CONFIG_ERROR);
                                            return;
                                        }
                                        attachmentInputRef.current?.click();
                                    }}
                                    className="text-slate hover:text-forest-soft disabled:opacity-50 cursor-pointer"
                                >
                                    <i className="fa-solid fa-paperclip"></i>
                                </button>
                                <button
                                    type="button"
                                    aria-label={voice.recording ? 'Dừng ghi âm' : 'Ghi âm tin nhắn thoại'}
                                    title={voice.recording ? 'Dừng ghi âm' : 'Ghi âm tin nhắn thoại'}
                                    disabled={uploadingMedia}
                                    onClick={() => (voice.recording ? voice.stopRecording() : void voice.startRecording())}
                                    className={`disabled:opacity-50 cursor-pointer ${voice.recording ? 'text-danger' : 'text-slate hover:text-forest-soft'}`}
                                >
                                    <i className={voice.recording ? 'fa-solid fa-stop' : 'fa-solid fa-microphone'}></i>
                                </button>
                                <button
                                    type="submit"
                                    aria-label="Gửi tin nhắn"
                                    disabled={uploadingMedia || voice.recording}
                                    className="w-8 h-8 rounded-full bg-forest-soft text-white flex items-center justify-center hover:bg-forest-deep disabled:opacity-50 transition cursor-pointer shrink-0"
                                >
                                    <i className="fa-solid fa-arrow-up text-xs"></i>
                                </button>
                            </div>
                        </form>
                    </>
                ) : (
                    <div className="flex flex-1 items-center justify-center text-sm text-slate">
                        Chọn một cuộc trò chuyện để bắt đầu.
                    </div>
                )}
            </div>
            {forwardMsg && (
                <ForwardDialog
                    previewText={forwardMsg.text}
                    previewImageUrl={forwardMsg.imageUrl}
                    previewAttachment={forwardMsg.attachment}
                    onForward={async (target: ForwardTarget) => {
                        const options = {
                            forwardedFrom: forwardMsg.sender,
                            imageUrl: forwardMsg.imageUrl,
                            attachment: forwardMsg.attachment,
                        };
                        const isActiveChat =
                            selectedChat &&
                            selectedChat.name === target.id &&
                            (selectedChat.type === 1) === (target.type === 'group');
                        await forwardMessage(target, forwardMsg.text, options);
                        if (isActiveChat) {
                            appendOptimisticMessage(target.id, encodeMessagePayload(forwardMsg.text, options));
                        }
                        if (target.type === 'direct') {
                            showChat(target.id);
                            setChatList((current) => {
                                const existing = current.some(
                                    (chat) =>
                                        chat.type === 0 &&
                                        typeof chat.name === 'string' &&
                                        chat.name.toLowerCase() === target.id.toLowerCase(),
                                );
                                return existing
                                    ? current
                                    : [{ name: target.id, type: 0, actionTime: '' }, ...current];
                            });
                        }
                    }}
                    onClose={() => setForwardMsg(null)}
                />
            )}
            {previewImage && (
                <ImagePreviewModal
                    imageUrl={previewImage.url}
                    caption={previewImage.caption}
                    onClose={() => setPreviewImage(null)}
                />
            )}
        </div>
    );
}