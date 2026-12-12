//  tắt quy tắc cấm sử dụng kiểu any
/* eslint-disable @typescript-eslint/no-explicit-any */

// Định nghĩa kiểu dl trả về từ Server
export interface ServerResponse {
    status: 'success' | 'error';
    event: string;
    data?: any;
    mes?: string;
}

type MessageListener = (data: ServerResponse) => void;
type OpenListener = () => void;
type CloseListener = () => void;

class WebSocketService {
    private ws: WebSocket | null = null;
    private url = 'wss://chat.longapp.io.vn/chat/chat';
    private listeners: MessageListener[] = [];
    private handlers: Map<string, MessageListener[]> = new Map();
    private onOpenCallbacks: OpenListener[] = [];
    private closeListeners: CloseListener[] = [];
    private hasConnectedBefore = false;
    private shouldReconnect = false;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;


    // Mở kết nối WebSocket
    public connect(): void {
        this.shouldReconnect = true;
        // Nếu đã kết nối rồi thì không kết nối lại nữa
        if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
            return;
        }
        const socket = new WebSocket(this.url);
        this.ws = socket;

        socket.onopen = () => {
            console.log('Đã kết nối thành công tới WebSocket server');
            // kết nối lại sau khi bị rớt mạng thì phải đăng nhập lại bằng RE_LOGIN
            const isReconnect = this.hasConnectedBefore;
            this.hasConnectedBefore = true;
            const session = this.getSession();
            if (isReconnect && session) {
                this.sendMessage('RE_LOGIN', { user: session.username, code: session.code });
            }

            // Gửi xác thực trước các callback đang chờ để giữ thứ tự gói tin.
            const callbacks = this.onOpenCallbacks;
            this.onOpenCallbacks = [];
            callbacks.forEach((cb) => cb());
        };

        // Khi nhận được dữ liệu từ server gửi về
        socket.onmessage = (event: MessageEvent) => {
            try {
                const response: ServerResponse = JSON.parse(event.data);
                // Bắn dữ liệu đó cho tất cả các component đang lắng nghe
                this.listeners.forEach((callback) => callback(response));

                // Bắn dữ liệu cho các handler đăng ký theo event
                const eventHandlers = this.handlers.get(response.event) ?? [];
                eventHandlers.forEach((h) => h(response));

                if (response.status === 'success' && response.data?.RE_LOGIN_CODE) {
                    if (localStorage.getItem('re_login_code')) {
                        localStorage.setItem('re_login_code', response.data.RE_LOGIN_CODE);
                    } else if (sessionStorage.getItem('re_login_code')) {
                        sessionStorage.setItem('re_login_code', response.data.RE_LOGIN_CODE);
                    }
                }
            } catch (error) {
                console.error('Lỗi parse JSON từ WebSocket:', error);
            }
        };

        socket.onclose = () => {
            if (this.ws !== socket) return;
            console.log('Mất kết nối WebSocket, đang thử kết nối lại sau 3 giây');
            this.ws = null;
            this.closeListeners.forEach((callback) => callback());
            if (this.shouldReconnect) {
                this.reconnectTimer = setTimeout(() => {
                    this.reconnectTimer = null;
                    this.connect();
                }, 3000);
            }
        };
    }
    public isConnected(): boolean {
        return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
    }

    // kết nối ws xog mới gửi dl
    public onOpen(callback: OpenListener) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            callback();
        } else {
            this.onOpenCallbacks.push(callback);
        }
    }

    // Gửi request lên server
    public sendMessage(event: string, payload: Record<string, unknown>): void {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            const messagePacket = {
                action: 'onchat',
                data: {
                    event: event,
                    data: payload,
                },
            };
            this.ws.send(JSON.stringify(messagePacket));
        } else {
            console.error('WebSocket chưa sẵn sàng', event);
        }
    }

    // Nhận phản hồi tư server
    public addListener(callback: MessageListener): () => void {
        this.listeners.push(callback);
        // return về hàm hủy lắng nghe để dọn dẹp bộ nhớ khi tắt component
        return () => {
            this.listeners = this.listeners.filter((cb) => cb !== callback);
        };
    }

    public addCloseListener(callback: CloseListener): () => void {
        this.closeListeners.push(callback);
        return () => {
            this.closeListeners = this.closeListeners.filter((listener) => listener !== callback);
        };
    }

    // Đăng ký lắng nghe theo sự kiện (cho Login/Register)
    public on(event: string, handler: MessageListener): void {
        const existing = this.handlers.get(event) ?? [];
        this.handlers.set(event, [...existing, handler]);
    }

    public off(event: string, handler: MessageListener): void {
        this.handlers.set(event, (this.handlers.get(event) ?? []).filter((h) => h !== handler));
    }

    public sendAction(event: string, data?: any): void {
        this.sendMessage(event, data || {});
    }

    // Promise-based request với timeout (dùng cho Login, Register)
    public request<T = ServerResponse>(
        sendEvent: string,
        listenEvent: string,
        data?: Record<string, unknown>,
        timeoutMs = 10000,
    ): Promise<T> {
        return new Promise((resolve, reject) => {
            const handler = (msg: ServerResponse) => {
                clearTimeout(timer);
                this.off(listenEvent, handler);
                resolve(msg as unknown as T);
            };

            const timer = setTimeout(() => {
                this.off(listenEvent, handler);
                reject(new Error('Yêu cầu quá thời gian chờ. Vui lòng thử lại.'));
            }, timeoutMs);

            this.onOpen(() => {
                this.on(listenEvent, handler);
                this.sendMessage(sendEvent, data ?? {});
            });

            // Kích hoạt kết nối nếu chưa có
            this.connect();
        });
    }

    public getSession(): { username: string; code: string } | null {
        const username = localStorage.getItem('username') || sessionStorage.getItem('username');
        const code = localStorage.getItem('re_login_code') || sessionStorage.getItem('re_login_code');
        if (username && code) return { username, code };
        return null;
    }

    public hasSession(): boolean {
        return !!this.getSession();
    }

    public logout(): void {
        this.shouldReconnect = false;
        if (this.reconnectTimer !== null) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        const socket = this.ws;
        this.ws = null;
        localStorage.removeItem('username');
        localStorage.removeItem('re_login_code');
        sessionStorage.removeItem('username');
        sessionStorage.removeItem('re_login_code');
        socket?.close();
        this.handlers.clear();
    }
}


export const wsService = new WebSocketService();