import type { Attachment } from '../types';

const MAX_UPLOAD_DIMENSION = 1600;
const JPEG_UPLOAD_QUALITY = 0.85;
const COMPRESS_THRESHOLD_BYTES = 800 * 1024;
const MAX_IMAGE_SIZE_MB = 10;
const MAX_ATTACHMENT_SIZE_MB = 20;
const MAX_FILE_SIZE_BYTES = MAX_IMAGE_SIZE_MB * 1024 * 1024;
const MAX_ATTACHMENT_SIZE_BYTES = MAX_ATTACHMENT_SIZE_MB * 1024 * 1024;
const BLOCKED_EXTENSIONS = new Set(['.exe', '.bat', '.cmd', '.com', '.msi', '.scr', '.ps1', '.vbs', '.sh']);

export const IMAGE_ACCEPT_TYPES = 'image/jpeg,image/png,image/gif,image/webp';
export const ATTACHMENT_ACCEPT_TYPES =
    '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,.7z,.mp3,.wav,.ogg,.m4a,.webm,audio/*';
export const ATTACHMENT_CONFIG_ERROR =
    'Chưa cấu hình dịch vụ lưu tệp (VITE_SUPABASE_* hoặc VITE_CLOUDINARY_* trong .env.local).';

const getCloudinaryConfig = () => {
    const cloudName = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME?.trim();
    const uploadPreset = import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET?.trim();
    return cloudName && uploadPreset ? { cloudName, uploadPreset } : null;
};

const getSupabaseConfig = () => {
    const url = import.meta.env.VITE_SUPABASE_URL?.trim();
    const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
    const bucket = import.meta.env.VITE_SUPABASE_BUCKET?.trim() || 'chat-files';
    return url && anonKey ? { url: url.replace(/\/+$/, ''), anonKey, bucket } : null;
};

export const hasAttachmentUploadConfig = (): boolean =>
    Boolean(getSupabaseConfig() || getCloudinaryConfig());

const prepareImageBlob = async (file: File): Promise<{ blob: Blob; fileName: string }> => {
    if (file.type === 'image/gif' || file.size <= COMPRESS_THRESHOLD_BYTES) {
        return { blob: file, fileName: file.name || 'image.jpg' };
    }

    const bitmap = await createImageBitmap(file);
    try {
        const scale = Math.min(1, MAX_UPLOAD_DIMENSION / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return { blob: file, fileName: file.name || 'image.jpg' };

        ctx.drawImage(bitmap, 0, 0, width, height);
        const compressed = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', JPEG_UPLOAD_QUALITY),
        );
        if (!compressed) return { blob: file, fileName: file.name || 'image.jpg' };

        const baseName = (file.name || 'image').replace(/\.[^.]+$/, '');
        return { blob: compressed, fileName: `${baseName}.jpg` };
    } finally {
        bitmap.close();
    }
};

const uploadToCloudinary = async (
    blob: Blob,
    fileName: string,
    cloudName: string,
    preset: string,
    resourceType: 'image' | 'auto' = 'image',
): Promise<string> => {
    const formData = new FormData();
    formData.append('file', blob, fileName);
    formData.append('upload_preset', preset);

    const response = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/upload`,
        {
            method: 'POST',
            body: formData,
        },
    );
    if (!response.ok) throw new Error('Không thể tải tệp lên Cloudinary.');
    const data = (await response.json()) as { secure_url?: string };
    if (!data.secure_url) throw new Error('Phản hồi từ Cloudinary không hợp lệ.');
    return data.secure_url;
};

const uploadToImgBb = async (blob: Blob, fileName: string, apiKey: string): Promise<string> => {
    const formData = new FormData();
    formData.append('image', blob, fileName);

    const response = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        body: formData,
    });
    if (!response.ok) throw new Error('Không thể tải ảnh lên ImgBB.');
    const data = (await response.json()) as { data?: { url?: string; display_url?: string } };
    const url = data.data?.url || data.data?.display_url;
    if (!url) throw new Error('Phản hồi từ ImgBB không hợp lệ.');
    return url;
};

const uploadToDevProxy = async (blob: Blob, fileName: string): Promise<string> => {
    const formData = new FormData();
    formData.append('files[]', blob, fileName);

    const response = await fetch('/__upload-uguu', {
        method: 'POST',
        body: formData,
    });
    if (!response.ok) throw new Error('Không thể tải ảnh lên máy chủ lưu trữ.');
    const data = (await response.json()) as { success?: boolean; files?: { url?: string }[] };
    const url = data.files?.[0]?.url;
    if (!data.success || !url) throw new Error('Không nhận được đường dẫn ảnh.');
    return url;
};

const uploadToSupabase = async (
    blob: Blob,
    fileName: string,
    mimeType: string,
    config: { url: string; anonKey: string; bucket: string },
): Promise<string> => {
    const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'file';
    const objectName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeName}`;
    const encodedBucket = encodeURIComponent(config.bucket);
    const encodedObject = encodeURIComponent(objectName);

    const response = await fetch(`${config.url}/storage/v1/object/${encodedBucket}/${encodedObject}`, {
        method: 'POST',
        headers: {
            apikey: config.anonKey,
            Authorization: `Bearer ${config.anonKey}`,
            'Content-Type': mimeType || 'application/octet-stream',
        },
        body: blob,
    });

    if (!response.ok) {
        const parsed = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
        const detail = parsed.message || parsed.error || '';
        throw new Error(detail ? `Không thể tải tệp lên Supabase: ${detail}` : 'Không thể tải tệp lên Supabase.');
    }

    return `${config.url}/storage/v1/object/public/${encodedBucket}/${encodedObject}`;
};

export const uploadImageFile = async (file: File): Promise<string> => {
    if (!file.type.startsWith('image/')) {
        throw new Error('Vui lòng chọn tệp hình ảnh hợp lệ.');
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
        throw new Error(`Ảnh quá lớn. Giới hạn tối đa ${MAX_IMAGE_SIZE_MB} MB.`);
    }

    const { blob, fileName } = await prepareImageBlob(file);

    const cloudinary = getCloudinaryConfig();
    if (cloudinary) {
        return uploadToCloudinary(blob, fileName, cloudinary.cloudName, cloudinary.uploadPreset, 'image');
    }

    const imgbbKey = import.meta.env.VITE_IMGBB_API_KEY?.trim();
    if (imgbbKey) {
        return uploadToImgBb(blob, fileName, imgbbKey);
    }

    const supabase = getSupabaseConfig();
    if (supabase) {
        return uploadToSupabase(blob, fileName, blob.type || 'image/jpeg', supabase);
    }

    if (import.meta.env.DEV) {
        return uploadToDevProxy(blob, fileName);
    }

    throw new Error('Chưa cấu hình dịch vụ tải ảnh (VITE_IMGBB_API_KEY, VITE_CLOUDINARY_* hoặc VITE_SUPABASE_*).');
};

export const uploadAttachmentFile = async (file: File): Promise<Attachment> => {
    const fileName = file.name?.trim() || 'tep-dinh-kem';
    const dotIndex = fileName.lastIndexOf('.');
    const ext = dotIndex === -1 ? '' : fileName.slice(dotIndex).toLowerCase();
    if (BLOCKED_EXTENSIONS.has(ext)) {
        throw new Error('Không hỗ trợ tải lên tệp thực thi.');
    }
    if (file.size <= 0) {
        throw new Error('Tệp rỗng, không thể gửi.');
    }
    if (file.size > MAX_ATTACHMENT_SIZE_BYTES) {
        throw new Error(`Tệp quá lớn. Giới hạn tối đa ${MAX_ATTACHMENT_SIZE_MB} MB.`);
    }

    const mimeType = (file.type || 'application/octet-stream').split(';')[0].trim();
    const supabase = getSupabaseConfig();
    const cloudinary = getCloudinaryConfig();

    let url: string;
    if (supabase) {
        url = await uploadToSupabase(file, fileName, mimeType, supabase);
    } else if (cloudinary) {
        url = await uploadToCloudinary(file, fileName, cloudinary.cloudName, cloudinary.uploadPreset, 'auto');
    } else {
        throw new Error(ATTACHMENT_CONFIG_ERROR);
    }

    return {
        fileName,
        sizeBytes: file.size,
        mimeType,
        url,
    };
};

export const extractClipboardImage = (items: DataTransferItemList | undefined): File | null => {
    if (!items) return null;
    for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
            return item.getAsFile();
        }
    }
    return null;
};
