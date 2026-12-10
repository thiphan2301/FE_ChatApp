import { useEffect, useRef, useState } from 'react';
import { ATTACHMENT_CONFIG_ERROR, hasAttachmentUploadConfig } from '../utils/imageCompress';

const RECORDING_MIME_CANDIDATES = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
];

const extensionForMime = (mimeType: string): string => {
    if (mimeType.includes('mp4')) return 'm4a';
    if (mimeType.includes('ogg')) return 'ogg';
    return 'webm';
};

interface UseVoiceRecorderOptions {
    onRecorded: (file: File) => void | Promise<void>;
    onError: (message: string) => void;
}

export const useVoiceRecorder = ({ onRecorded, onError }: UseVoiceRecorderOptions) => {
    const [recording, setRecording] = useState(false);
    const [elapsedSeconds, setElapsedSeconds] = useState(0);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const timerRef = useRef<number | null>(null);
    const chunksRef = useRef<Blob[]>([]);
    const discardRef = useRef(false);

    const cleanupMedia = () => {
        if (timerRef.current !== null) {
            window.clearInterval(timerRef.current);
            timerRef.current = null;
        }
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        setElapsedSeconds(0);
    };

    useEffect(() => () => {
        discardRef.current = true;
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
        }
        cleanupMedia();
    }, []);

    const startRecording = async () => {
        if (recording) return;
        if (!hasAttachmentUploadConfig()) {
            onError(ATTACHMENT_CONFIG_ERROR);
            return;
        }
        if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
            onError('Trình duyệt hiện tại không hỗ trợ ghi âm.');
            return;
        }

        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const supportedMime = RECORDING_MIME_CANDIDATES.find((candidate) =>
                MediaRecorder.isTypeSupported(candidate),
            );
            const recorder = supportedMime
                ? new MediaRecorder(stream, { mimeType: supportedMime })
                : new MediaRecorder(stream);

            streamRef.current = stream;
            recorderRef.current = recorder;
            chunksRef.current = [];
            discardRef.current = false;

            recorder.ondataavailable = (event) => {
                if (event.data.size > 0) chunksRef.current.push(event.data);
            };

            recorder.onstop = () => {
                const shouldDiscard = discardRef.current;
                const chunks = chunksRef.current;
                const rawMime = recorder.mimeType || supportedMime || 'audio/webm';
                cleanupMedia();
                if (shouldDiscard || chunks.length === 0) return;

                const cleanMime = rawMime.split(';')[0].trim() || 'audio/webm';
                const blob = new Blob(chunks, { type: cleanMime });
                const ext = extensionForMime(cleanMime);
                const file = new File([blob], `ghi-am-${Date.now()}.${ext}`, { type: cleanMime });
                void onRecorded(file);
            };

            recorder.start(250);
            setRecording(true);
            setElapsedSeconds(0);
            timerRef.current = window.setInterval(() => {
                setElapsedSeconds((seconds) => seconds + 1);
            }, 1000);
        } catch {
            cleanupMedia();
            onError('Không thể truy cập micro. Vui lòng kiểm tra quyền trình duyệt.');
        }
    };

    const stopRecording = () => {
        if (!recorderRef.current || recorderRef.current.state === 'inactive') return;
        discardRef.current = false;
        recorderRef.current.stop();
    };

    const cancelRecording = () => {
        discardRef.current = true;
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
        } else {
            cleanupMedia();
        }
    };

    return {
        recording,
        elapsedSeconds,
        startRecording,
        stopRecording,
        cancelRecording,
    };
};
