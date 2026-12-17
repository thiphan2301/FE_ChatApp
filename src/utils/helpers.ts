import type { ActiveDevice, ConversationMember } from '../types';

export const normalizeText = (text: string): string =>
    text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .trim();

const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const WEEK_IN_DAYS = 7;

const startOfDay = (date: Date): number =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

const dayDifference = (date: Date, now: Date): number =>
    Math.round((startOfDay(now) - startOfDay(date)) / DAY_IN_MS);

export const parseDateTime = (value: string): Date =>
    new Date(value.includes('T') ? value : value.replace(' ', 'T'));

const pad = (value: number): string => String(value).padStart(2, '0');

export const formatTime = (iso: string): string => {
    const date = parseDateTime(iso);
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const formatConversationTime = (iso: string, now: Date = new Date()): string => {
    const date = parseDateTime(iso);
    if (Number.isNaN(date.getTime())) return '';
    const difference = dayDifference(date, now);
    if (difference <= 0) return formatTime(iso);
    if (difference === 1) return 'Hôm qua';
    if (difference < WEEK_IN_DAYS) return WEEKDAYS[date.getDay()];
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}`;
};

export const formatDayLabel = (iso: string, now: Date = new Date()): string => {
    const date = parseDateTime(iso);
    const dayAndMonth = `${date.getDate()} tháng ${date.getMonth() + 1}`;
    const difference = dayDifference(date, now);
    if (difference === 0) return `Hôm nay, ${dayAndMonth}`;
    if (difference === 1) return `Hôm qua, ${dayAndMonth}`;
    return `${WEEKDAYS[date.getDay()]}, ${dayAndMonth}`;
};

export const isSameDay = (firstIso: string, secondIso: string): boolean =>
    startOfDay(parseDateTime(firstIso)) === startOfDay(parseDateTime(secondIso));

const FILE_UNITS = ['B', 'KB', 'MB', 'GB'];

export const formatFileSize = (bytes: number): string => {
    let value = Math.max(0, bytes);
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < FILE_UNITS.length - 1) {
        value /= 1024;
        unitIndex += 1;
    }
    const rounded = unitIndex === 0 ? String(value) : value.toFixed(1).replace('.', ',');
    return `${rounded} ${FILE_UNITS[unitIndex]}`;
};

export const formatSharedDay = (iso: string, now: Date = new Date()): string => {
    const date = parseDateTime(iso);
    if (Number.isNaN(date.getTime())) return '';
    const difference = dayDifference(date, now);
    if (difference === 0) return 'Hôm nay';
    if (difference === 1) return 'Hôm qua';
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}`;
};

export const getFileExtension = (fileName: string): string => {
    const dotIndex = fileName.lastIndexOf('.');
    return dotIndex === -1 ? 'FILE' : fileName.slice(dotIndex + 1).toUpperCase();
};

export const formatDuration = (seconds: number): string => {
    const safeSeconds = Math.max(0, Math.floor(seconds));
    return `${pad(Math.floor(safeSeconds / 60))}:${pad(safeSeconds % 60)}`;
};

export const countCharacters = (text: string): number => Array.from(text).length;

export const limitCharacters = (text: string, maxLength: number): string =>
    Array.from(text).slice(0, maxLength).join('');

export const readAvatarAsDataUrl = async (file: File): Promise<string> => {
    const image = await createImageBitmap(file);
    const maxDimension = 256;
    const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');

    if (!context) {
        image.close();
        throw new Error('Không thể xử lý ảnh đại diện.');
    }

    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    return canvas.toDataURL('image/webp', 0.85);
};

const DEFAULT_LATENCY_MS = 250;

export const simulateLatency = (milliseconds: number = DEFAULT_LATENCY_MS): Promise<void> =>
    new Promise((resolve) => {
        window.setTimeout(resolve, milliseconds);
    });

export const NO_STATUS_ID = 'none';
export const BIO_MAX_LENGTH = 160;
export const DISPLAY_NAME_MAX_LENGTH = 50;
export const AVATAR_MAX_SIZE_BYTES = 5 * 1024 * 1024;
export const AVATAR_MAX_SIZE_LABEL = '5 MB';
export const AVATAR_ACCEPTED_TYPES = ['image/jpeg', 'image/png'];

export interface ProfileErrors {
    displayName?: string;
}

export const validateDisplayName = (value: string): string | undefined => {
    if (value.trim().length === 0) return 'Vui lòng nhập tên hiển thị.';
    if (value.length > DISPLAY_NAME_MAX_LENGTH) return `Tên hiển thị tối đa ${DISPLAY_NAME_MAX_LENGTH} ký tự.`;
    return undefined;
};

export const validateAvatarFile = (file: File): string | undefined => {
    if (!AVATAR_ACCEPTED_TYPES.includes(file.type)) return 'Chỉ hỗ trợ ảnh JPG hoặc PNG.';
    if (file.size > AVATAR_MAX_SIZE_BYTES) return `Ảnh vượt quá ${AVATAR_MAX_SIZE_LABEL}.`;
    return undefined;
};

export const fieldInputClass = (invalid: boolean): string =>
    `w-full rounded-xl border bg-surface px-4 py-3 text-sm text-ink outline-none transition placeholder:text-mist focus:border-forest-soft ${
        invalid ? 'border-danger' : 'border-line'
    }`;

export const detectCurrentDevice = (userAgent: string = navigator.userAgent): ActiveDevice => {
    const browser = /Edg\//.test(userAgent)
        ? 'Edge'
        : /OPR\//.test(userAgent)
            ? 'Opera'
            : /Firefox\//.test(userAgent)
                ? 'Firefox'
                : /Chrome\//.test(userAgent)
                    ? 'Chrome'
                    : /Safari\//.test(userAgent)
                        ? 'Safari'
                        : 'Trình duyệt';
    const system = /Windows/.test(userAgent)
        ? 'Windows'
        : /Android/.test(userAgent)
            ? 'Android'
            : /iPhone|iPad|iPod/.test(userAgent)
                ? 'iOS'
                : /Macintosh|Mac OS X/.test(userAgent)
                    ? 'macOS'
                    : /Linux/.test(userAgent)
                        ? 'Linux'
                        : 'thiết bị này';
    return { id: 'current-device', name: `${browser} trên ${system}`, isCurrent: true };
};

const foldCharacter = (character: string): string =>
    character
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase();

export const findMatchRanges = (text: string, query: string): Array<[number, number]> => {
    const needle = normalizeText(query);
    if (!needle) return [];
    let folded = '';
    const starts: number[] = [];
    const ends: number[] = [];
    let offset = 0;
    for (const character of text) {
        const piece = foldCharacter(character);
        for (let index = 0; index < piece.length; index += 1) {
            starts.push(offset);
            ends.push(offset + character.length);
        }
        folded += piece;
        offset += character.length;
    }
    const ranges: Array<[number, number]> = [];
    let from = 0;
    for (let found = folded.indexOf(needle, from); found !== -1; found = folded.indexOf(needle, from)) {
        ranges.push([starts[found], ends[found + needle.length - 1]]);
        from = found + needle.length;
    }
    return ranges;
};

export const describeMember = (member: ConversationMember): string => {
    if (member.role === 'admin') return 'Quản trị viên';
    return member.online ? 'Đang hoạt động' : 'Không hoạt động';
};

export const formatStatus = (status: { emoji: string; label: string }): string =>
    [status.emoji, status.label].filter(Boolean).join(' ');

export const formatDateTime = (iso: string): string => {
    const date = parseDateTime(iso);
    return `${formatTime(iso)} · ${date.getDate()} tháng ${date.getMonth() + 1}, ${date.getFullYear()}`;
};
