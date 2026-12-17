import { createSlice } from '@reduxjs/toolkit';
import { getSettings, updateSettings } from '../../services/accountService';
import type { AccountSettings, UpdateSettingsPayload } from '../../types';
import { signOutUser } from '../actions';
import { createAppAsyncThunk, getErrorMessage } from '../hooks';
import type { LoadStatus } from './profileSlice';

interface SettingsState {
    settings: AccountSettings | null;
    snapshot: AccountSettings | null;
    status: LoadStatus;
}

const initialState: SettingsState = {
    settings: null,
    snapshot: null,
    status: 'idle',
};

export const fetchSettings = createAppAsyncThunk(
    'settings/fetchSettings',
    async (_arg: void, { rejectWithValue }) => {
        try {
            return await getSettings();
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, 'Không tải được cài đặt.'));
        }
    },
    { condition: (_arg, { getState }) => getState().settings.status !== 'loading' },
);

export const changeSettings = createAppAsyncThunk<AccountSettings, UpdateSettingsPayload>(
    'settings/changeSettings',
    async (payload, { rejectWithValue }) => {
        try {
            return await updateSettings(payload);
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, 'Không lưu được cài đặt.'));
        }
    },
);

const settingsSlice = createSlice({
    name: 'settings',
    initialState,
    reducers: {},
    extraReducers: (builder) => {
        builder
            .addCase(fetchSettings.pending, (state) => {
                state.status = 'loading';
            })
            .addCase(fetchSettings.fulfilled, (state, action) => {
                state.status = 'succeeded';
                state.settings = action.payload;
            })
            .addCase(fetchSettings.rejected, (state) => {
                state.status = 'failed';
            })
            .addCase(changeSettings.pending, (state, action) => {
                state.snapshot = state.settings;
                if (state.settings) state.settings = { ...state.settings, ...action.meta.arg };
            })
            .addCase(changeSettings.fulfilled, (state, action) => {
                state.snapshot = null;
                state.settings = action.payload;
            })
            .addCase(changeSettings.rejected, (state) => {
                if (state.snapshot) state.settings = state.snapshot;
                state.snapshot = null;
            })
            .addCase(signOutUser.fulfilled, () => initialState);
    },
});

export default settingsSlice.reducer;
