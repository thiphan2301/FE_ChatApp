import { Component } from 'react';
import type { ReactNode } from 'react';
import { PrimaryButton } from './PrimaryButton';

interface ErrorBoundaryProps {
    children: ReactNode;
}

interface ErrorBoundaryState {
    hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    state: ErrorBoundaryState = { hasError: false };

    static getDerivedStateFromError(): ErrorBoundaryState {
        return { hasError: true };
    }

    render() {
        if (!this.state.hasError) return this.props.children;
        return (
            <div
                role="alert"
                className="ui-isolated flex h-full w-full flex-col items-center justify-center gap-3 p-8 text-center"
            >
                <h1 className="text-xl font-semibold text-ink">Đã có lỗi xảy ra</h1>
                <p className="max-w-sm text-sm text-slate">
                    Trang này gặp sự cố không mong muốn. Hãy tải lại trang để tiếp tục, hoặc chuyển sang mục khác ở thanh bên.
                </p>
                <PrimaryButton fullWidth={false} onClick={() => window.location.reload()} className="mt-2 px-6">
                    Tải lại trang
                </PrimaryButton>
            </div>
        );
    }
}
