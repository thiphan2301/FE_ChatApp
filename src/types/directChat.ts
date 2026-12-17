export interface DirectChat {
    name: string;
    type: number;
    actionTime?: string;
}

export interface DirectMessage {
    id?: number | string;
    _localId?: string;
    name?: string;
    from?: string;
    to?: string;
    type?: number | string;
    mes?: string;
    text?: string;
    createAt?: string;
}

export interface PendingSend {
    to: string;
    mes: string;
    localId: string;
    expiresAt: number;
}
