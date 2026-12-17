import { wsService } from './websocketService';
import type { ServerResponse } from './websocketService';
import type { DirectChat, DirectMessage } from '../types/directChat';
import { parseDateTime } from '../utils/helpers';

export const HISTORY_PAGE_SIZE = 50;
const REQUEST_TIMEOUT_MS = 10000;
const TIMEOUT_ERROR = 'Yêu cầu quá thời gian chờ. Vui lòng thử lại.';
const GENERIC_ERROR = 'Có lỗi xảy ra. Vui lòng thử lại.';
export const DISCONNECTED_ERROR = 'Mất kết nối tới máy chủ. Tin nhắn chưa được gửi; vui lòng thử lại.';

// Server không gửi kèm tên người dùng trong phản hồi, nên các yêu cầu cùng loại
// phải chạy lần lượt để biết phản hồi nào thuộc yêu cầu nào.
const requestQueues = new Map<string, Promise<unknown>>();

const waitForResponse = (event: string, payload: Record<string, unknown>): Promise<ServerResponse> =>
    new Promise((resolve, reject) => {
        let settled = false;
        const finish = (action: () => void) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            removeListener();
            action();
        };
        const removeListener = wsService.addListener((response) => {
            if (response.event !== event) return;
            if (response.status === 'success') finish(() => resolve(response));
            else finish(() => reject(new Error(response.mes || GENERIC_ERROR)));
        });
        const timer = setTimeout(() => finish(() => reject(new Error(TIMEOUT_ERROR))), REQUEST_TIMEOUT_MS);
        wsService.onOpen(() => {
            if (!settled) wsService.sendMessage(event, payload);
        });
    });

const request = (event: string, payload: Record<string, unknown> = {}): Promise<ServerResponse> => {
    const previous = requestQueues.get(event) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => waitForResponse(event, payload));
    requestQueues.set(event, run.catch(() => undefined));
    return run;
};

export const getCurrentUsername = (): string => localStorage.getItem('username') || '';

const sortMessagesByTime = (items: DirectMessage[]): DirectMessage[] => {
    const timestamps = items.map((message) =>
        typeof message.createAt === 'string' ? parseDateTime(message.createAt).getTime() : Number.NaN,
    );
    if (timestamps.some((timestamp) => !Number.isFinite(timestamp))) return items;

    return items
        .map((message, index) => ({ message, index, timestamp: timestamps[index] }))
        .sort((first, second) => first.timestamp - second.timestamp || first.index - second.index)
        .map(({ message }) => message);
};

export const fetchChatList = async (): Promise<DirectChat[]> => {
    const response = await request('GET_USER_LIST');
    return Array.isArray(response.data) ? (response.data as DirectChat[]) : [];
};

export const fetchChatHistory = async (chat: DirectChat, page: number): Promise<DirectMessage[]> => {
    const event = chat.type === 1 ? 'GET_ROOM_CHAT_MES' : 'GET_PEOPLE_CHAT_MES';
    const response = await request(event, { name: chat.name, page });
    let data: unknown = response.data;
    if (data && typeof data === 'object' && 'chatMess' in data) {
        data = (data as { chatMess: unknown }).chatMess;
    }
    return sortMessagesByTime(Array.isArray(data) ? (data as DirectMessage[]) : []);
};

export const fetchUserOnline = async (name: string): Promise<boolean> => {
    const response = await request('CHECK_USER_ONLINE', { user: name });
    return Boolean(response.data?.status);
};

export const sendChatMessage = (chat: DirectChat, wireText: string): void => {
    if (!wsService.isConnected()) throw new Error(DISCONNECTED_ERROR);
    wsService.sendMessage('SEND_CHAT', {
        type: chat.type === 1 ? 'room' : 'people',
        to: chat.name,
        mes: wireText,
    });
};
