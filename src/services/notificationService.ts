import type { UserMessage } from '../types';
import { formatAttachmentLabel } from '../utils/messageCodec';
import { getStoredSettings } from './accountService';
import { isRoomMuted, subscribeChatEvents } from './chatService';

export type NotificationAccess = 'granted' | 'denied' | 'default' | 'unsupported';

const NOTIFICATION_BODY_MAX_LENGTH = 120;
const BEEP_FREQUENCY_HZ = 880;
const BEEP_VOLUME = 0.08;
const BEEP_DURATION_SECONDS = 0.15;

let audioContext: AudioContext | null = null;

const playBeep = (): void => {
    try {
        audioContext ??= new AudioContext();
        void audioContext.resume();
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        oscillator.frequency.value = BEEP_FREQUENCY_HZ;
        gain.gain.value = BEEP_VOLUME;
        oscillator.connect(gain);
        gain.connect(audioContext.destination);
        oscillator.start();
        oscillator.stop(audioContext.currentTime + BEEP_DURATION_SECONDS);
    } catch {
        return;
    }
};

const formatNotificationPreview = (message: UserMessage): string => {
    if (message.text.trim()) return message.text.trim();
    if (message.attachment) return formatAttachmentLabel(message.attachment);
    if (message.imageUrl) return '[Hình ảnh]';
    return 'Tin nhắn mới';
};

const notifyIncomingMessage = (title: string, body: string, tag: string): void => {
    const settings = getStoredSettings();
    if (settings.messageSound) playBeep();
    if (settings.desktopNotifications && getNotificationAccess() === 'granted') {
        const notification = new Notification(title, {
            body: body.slice(0, NOTIFICATION_BODY_MAX_LENGTH),
            tag,
        });
        notification.onclick = () => {
            window.focus();
            notification.close();
        };
    }
};

export const getNotificationAccess = (): NotificationAccess =>
    'Notification' in window ? Notification.permission : 'unsupported';

export const requestNotificationAccess = async (): Promise<NotificationAccess> =>
    'Notification' in window ? Notification.requestPermission() : 'unsupported';

export const startMessageNotifications = (): (() => void) =>
    subscribeChatEvents((event) => {
        if (event.type === 'message') {
            if (event.fromMe || event.viewing || isRoomMuted(event.roomId)) return;
            const preview = formatNotificationPreview(event.message);
            notifyIncomingMessage(event.roomId, `${event.message.senderId}: ${preview}`, event.roomId);
            return;
        }

        if (event.type === 'directMessage') {
            if (event.fromMe || event.viewing) return;
            const preview = formatNotificationPreview(event.message);
            notifyIncomingMessage(
                event.partnerId,
                preview,
                `direct:${event.partnerId.toLowerCase()}`,
            );
        }
    });
