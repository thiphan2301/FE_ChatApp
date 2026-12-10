import type { Attachment } from '../../types';
import { formatDuration, formatFileSize, getFileExtension } from '../../utils/helpers';

interface FileAttachmentProps {
    fileName: string;
    subtitle: string;
    downloadUrl: string;
    bordered?: boolean;
}

export const FileAttachment = ({ fileName, subtitle, downloadUrl, bordered = false }: FileAttachmentProps) => (
    <div
        className={`flex items-center gap-3 rounded-xl bg-surface p-2.5 ${bordered ? 'border border-line' : ''}`}
    >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sage text-forest-soft">
            <i className="fa-regular fa-file-lines" aria-hidden="true"></i>
        </span>
        <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-ink">{fileName}</p>
            <p className="text-[11px] text-mist">{subtitle}</p>
        </div>
        <a
            href={downloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            download={fileName}
            aria-label={`Tải ${fileName}`}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate transition hover:bg-sage hover:text-forest-soft"
        >
            <i className="fa-solid fa-download text-sm" aria-hidden="true"></i>
        </a>
    </div>
);

export const AttachmentMessage = ({ attachment }: { attachment: Attachment }) => {
    if (attachment.mimeType.startsWith('audio/')) {
        return (
            <div className="flex flex-col gap-1.5 rounded-xl bg-surface/80 p-2">
                <audio controls preload="metadata" src={attachment.url} className="h-9 max-w-[260px]" />
                <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-mist">
                    <span className="truncate">Tin nhắn thoại · {formatFileSize(attachment.sizeBytes)}</span>
                    <a
                        href={attachment.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        download={attachment.fileName}
                        aria-label="Tải tin nhắn thoại"
                        className="text-slate hover:text-forest-soft"
                    >
                        <i className="fa-solid fa-download" aria-hidden="true"></i>
                    </a>
                </div>
            </div>
        );
    }

    return (
        <FileAttachment
            fileName={attachment.fileName}
            subtitle={`${getFileExtension(attachment.fileName)} · ${formatFileSize(attachment.sizeBytes)}`}
            downloadUrl={attachment.url}
        />
    );
};

interface AttachmentDraftBannerProps {
    attachment: Attachment;
    onRemove: () => void;
}

export const AttachmentDraftBanner = ({ attachment, onRemove }: AttachmentDraftBannerProps) => {
    const isAudio = attachment.mimeType.startsWith('audio/');
    return (
        <div className="mb-2 flex items-center gap-3 rounded-xl border border-line bg-paper px-3 py-2">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sage text-forest-soft">
                <i className={isAudio ? 'fa-solid fa-microphone' : 'fa-regular fa-file-lines'} aria-hidden="true"></i>
            </span>
            <div className="min-w-0 flex-1">
                {isAudio ? (
                    <audio controls preload="metadata" src={attachment.url} className="h-8 w-full max-w-[260px]" />
                ) : (
                    <>
                        <p className="truncate text-[12px] font-medium text-ink">{attachment.fileName}</p>
                        <p className="text-[11px] text-mist">
                            {getFileExtension(attachment.fileName)} · {formatFileSize(attachment.sizeBytes)}
                        </p>
                    </>
                )}
            </div>
            <button
                type="button"
                onClick={onRemove}
                aria-label="Bỏ tệp đính kèm"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate transition hover:bg-surface hover:text-ink"
            >
                <i className="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
            </button>
        </div>
    );
};

interface VoiceRecordingBannerProps {
    elapsedSeconds: number;
    onCancel: () => void;
    onFinish: () => void;
}

export const VoiceRecordingBanner = ({ elapsedSeconds, onCancel, onFinish }: VoiceRecordingBannerProps) => (
    <div
        role="status"
        className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-line bg-paper px-3 py-2"
    >
        <div className="flex items-center gap-2.5 text-xs font-medium text-ink">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" aria-hidden="true" />
            <span>Đang ghi âm · {formatDuration(elapsedSeconds)}</span>
        </div>
        <div className="flex items-center gap-2">
            <button
                type="button"
                onClick={onCancel}
                className="rounded-lg border border-line bg-surface px-3 py-1 text-xs font-medium text-slate transition hover:text-ink"
            >
                Hủy
            </button>
            <button
                type="button"
                onClick={onFinish}
                className="rounded-lg bg-forest-soft px-3 py-1 text-xs font-medium text-white transition hover:bg-forest-deep"
            >
                Hoàn tất
            </button>
        </div>
    </div>
);
