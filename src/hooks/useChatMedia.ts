import { useState } from 'react';
import type { ChangeEvent, ClipboardEvent } from 'react';
import type { Attachment } from '../types';
import {
    ATTACHMENT_CONFIG_ERROR,
    extractClipboardImage,
    hasAttachmentUploadConfig,
    uploadAttachmentFile,
    uploadImageFile,
} from '../utils/imageCompress';
import { useVoiceRecorder } from './useVoiceRecorder';

interface UseChatMediaOptions {
    onError: (message: string | null) => void;
    onAttached?: () => void;
}

export const useChatMedia = ({ onError, onAttached }: UseChatMediaOptions) => {
    const [imageUrl, setImageUrl] = useState<string | null>(null);
    const [attachment, setAttachment] = useState<Attachment | null>(null);
    const [uploadingKind, setUploadingKind] = useState<'image' | 'file' | null>(null);

    const attachImageFile = async (file: File) => {
        onError(null);
        setUploadingKind('image');
        try {
            const uploadedUrl = await uploadImageFile(file);
            setImageUrl(uploadedUrl);
            onAttached?.();
        } catch (error) {
            onError(error instanceof Error ? error.message : 'Không thể tải hình ảnh.');
        } finally {
            setUploadingKind(null);
        }
    };

    const attachDocumentFile = async (file: File) => {
        if (file.type.startsWith('image/')) {
            await attachImageFile(file);
            return;
        }
        onError(null);
        setUploadingKind('file');
        try {
            const uploaded = await uploadAttachmentFile(file);
            setAttachment(uploaded);
            onAttached?.();
        } catch (error) {
            onError(error instanceof Error ? error.message : 'Không thể tải tệp lên.');
        } finally {
            setUploadingKind(null);
        }
    };

    const voice = useVoiceRecorder({
        onRecorded: attachDocumentFile,
        onError: (message) => onError(message),
    });

    const handleImageChange = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void attachImageFile(file);
    };

    const handleAttachmentChange = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void attachDocumentFile(file);
    };

    const canPickAttachment = (): boolean => {
        if (!hasAttachmentUploadConfig()) {
            onError(ATTACHMENT_CONFIG_ERROR);
            return false;
        }
        return true;
    };

    const handlePaste = (event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const file = extractClipboardImage(event.clipboardData?.items);
        if (!file) return;
        event.preventDefault();
        void attachImageFile(file);
    };

    const clear = () => {
        setImageUrl(null);
        setAttachment(null);
        if (voice.recording) voice.cancelRecording();
    };

    return {
        imageUrl,
        setImageUrl,
        attachment,
        setAttachment,
        uploadingKind,
        uploading: uploadingKind !== null,
        voice,
        handleImageChange,
        handleAttachmentChange,
        canPickAttachment,
        handlePaste,
        clear,
    };
};
