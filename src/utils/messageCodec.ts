import type { Attachment, ReplyReference, SendMessageOptions } from '../types';

const WIRE_PREFIX = '::CHATAPP::';
const REPLY_PREVIEW_MAX_LENGTH = 100;

interface WireReply {
    id?: string;
    a: string;
    t: string;
}

interface WireAttachment {
    n: string;
    s: number;
    m: string;
    u: string;
}

interface WirePayload {
    r?: WireReply;
    f?: string;
    img?: string;
    att?: WireAttachment;
    t?: string;
}

export interface DecodedMessagePayload {
    text: string;
    replyTo?: ReplyReference;
    forwardedFrom?: string;
    imageUrl?: string;
    attachment?: Attachment;
}

const truncateReplyText = (text: string): string => {
    const normalized = text.replace(/\s+/g, ' ').trim();
    const chars = Array.from(normalized);
    if (chars.length <= REPLY_PREVIEW_MAX_LENGTH) return normalized;
    return `${chars.slice(0, REPLY_PREVIEW_MAX_LENGTH - 1).join('')}…`;
};

const containsEmoji = (text: string): boolean =>
    /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\u2600-\u27BF]/.test(text);

const escapeUnicodeJson = (json: string): string =>
    json.replace(/[\u0080-\uFFFF]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);

const isSafeHttpUrl = (url: unknown): url is string =>
    typeof url === 'string' && /^https?:\/\/\S+$/i.test(url.trim());

const isSafeImageUrl = (url: unknown): url is string => {
    if (typeof url !== 'string') return false;
    const trimmed = url.trim();
    return (
        /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed) ||
        /^https?:\/\/\S+$/i.test(trimmed)
    );
};

const parseAttachment = (raw: unknown): Attachment | undefined => {
    if (typeof raw !== 'object' || raw === null) return undefined;
    const att = raw as Partial<WireAttachment>;
    if (!isSafeHttpUrl(att.u) || typeof att.n !== 'string' || !att.n.trim()) return undefined;
    const sizeBytes = typeof att.s === 'number' && Number.isFinite(att.s) && att.s >= 0 ? att.s : 0;
    const mimeType = typeof att.m === 'string' && att.m.trim() ? att.m.trim() : 'application/octet-stream';
    return {
        fileName: att.n.trim(),
        sizeBytes,
        mimeType,
        url: att.u.trim(),
    };
};

export const formatAttachmentLabel = (attachment: Attachment): string =>
    attachment.mimeType.startsWith('audio/') ? '[Tin nhắn thoại]' : `[Tệp] ${attachment.fileName}`;

export const createReplyReference = (
    senderId: string,
    text: string,
    messageId?: string,
    hasImage?: boolean,
    attachment?: Attachment,
): ReplyReference => ({
    messageId,
    senderId,
    text:
        truncateReplyText(text) ||
        (attachment ? truncateReplyText(formatAttachmentLabel(attachment)) : hasImage ? '[Hình ảnh]' : ''),
});

export const encodeMessagePayload = (text: string, options?: SendMessageOptions): string => {
    const reply = options?.replyTo;
    const forwardedFrom = options?.forwardedFrom?.trim();
    const imageUrl = options?.imageUrl?.trim();
    const attachment = options?.attachment;
    const hasEmoji = containsEmoji(text);
    if (!reply && !forwardedFrom && !imageUrl && !attachment && !hasEmoji) return text;

    const wire: WirePayload = {};
    if (hasEmoji) wire.t = text;
    if (reply) {
        wire.r = {
            ...(reply.messageId ? { id: reply.messageId } : {}),
            a: reply.senderId,
            t: truncateReplyText(reply.text),
        };
    }
    if (forwardedFrom) {
        wire.f = forwardedFrom;
    }
    if (imageUrl) {
        wire.img = imageUrl;
    }
    if (attachment) {
        wire.att = {
            n: attachment.fileName,
            s: attachment.sizeBytes,
            m: attachment.mimeType,
            u: attachment.url,
        };
    }

    const serializedWire = JSON.stringify(wire);
    const header = `${WIRE_PREFIX}${hasEmoji ? escapeUnicodeJson(serializedWire) : serializedWire}`;
    const body = hasEmoji ? '' : text;
    return body ? `${header}\n${body}` : header;
};

export const decodeMessagePayload = (raw: string): DecodedMessagePayload => {
    if (!raw.startsWith(WIRE_PREFIX)) return { text: raw };

    // JSON.stringify escapes raw newlines, so the first newline cleanly separates metadata from body.
    const lineEnd = raw.indexOf('\n');
    const jsonPart = lineEnd === -1 ? raw.slice(WIRE_PREFIX.length) : raw.slice(WIRE_PREFIX.length, lineEnd);
    const body = lineEnd === -1 ? '' : raw.slice(lineEnd + 1);

    try {
        const parsed = JSON.parse(jsonPart) as unknown;
        if (typeof parsed !== 'object' || parsed === null) return { text: raw };

        const wire = parsed as WirePayload;
        const text = typeof wire.t === 'string' ? wire.t : body;
        const replyTo =
            wire.r && typeof wire.r.a === 'string'
                ? {
                      messageId: typeof wire.r.id === 'string' ? wire.r.id : undefined,
                      senderId: wire.r.a,
                      text: typeof wire.r.t === 'string' ? wire.r.t : '',
                  }
                : undefined;
        const forwardedFrom =
            typeof wire.f === 'string' && wire.f.trim() ? wire.f.trim() : undefined;
        const imageUrl = isSafeImageUrl(wire.img) ? wire.img.trim() : undefined;
        const attachment = parseAttachment(wire.att);

        if (!replyTo && !forwardedFrom && !imageUrl && !attachment && typeof wire.t !== 'string') {
            return { text: raw };
        }

        return {
            text,
            replyTo,
            forwardedFrom,
            imageUrl,
            attachment,
        };
    } catch {
        return { text: raw };
    }
};
