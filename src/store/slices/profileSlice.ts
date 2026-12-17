import { createSlice } from '@reduxjs/toolkit';
import { getCurrentUser, getStatusOptions, updateProfile } from '../../services/accountService';
import type { StatusOption, UpdateProfilePayload, UserProfile } from '../../types';
import { signOutUser } from '../actions';
import { createAppAsyncThunk, getErrorMessage } from '../hooks';

export type LoadStatus = 'idle' | 'loading' | 'succeeded' | 'failed';
export type SaveStatus = 'idle' | 'saving' | 'failed';

interface ProfileState {
    profile: UserProfile | null;
    statuses: StatusOption[];
    status: LoadStatus;
    saveStatus: SaveStatus;
}

const initialState: ProfileState = {
    profile: null,
    statuses: [],
    status: 'idle',
    saveStatus: 'idle',
};

export const fetchProfile = createAppAsyncThunk(
    'profile/fetchProfile',
    async (_arg: void, { rejectWithValue }) => {
        try {
            const [profile, statuses] = await Promise.all([getCurrentUser(), getStatusOptions()]);
            return { profile, statuses };
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, 'Không tải được hồ sơ.'));
        }
    },
    { condition: (_arg, { getState }) => getState().profile.status !== 'loading' },
);

export const saveProfile = createAppAsyncThunk(
    'profile/saveProfile',
    async (payload: UpdateProfilePayload, { rejectWithValue }) => {
        try {
            return await updateProfile(payload);
        } catch (error) {
            return rejectWithValue(getErrorMessage(error, 'Không lưu được hồ sơ.'));
        }
    },
);

const profileSlice = createSlice({
    name: 'profile',
    initialState,
    reducers: {
        saveErrorCleared(state) {
            if (state.saveStatus === 'failed') state.saveStatus = 'idle';
        },
    },
    extraReducers: (builder) => {
        builder
            .addCase(fetchProfile.pending, (state) => {
                state.status = 'loading';
            })
            .addCase(fetchProfile.fulfilled, (state, action) => {
                state.status = 'succeeded';
                state.profile = action.payload.profile;
                state.statuses = action.payload.statuses;
            })
            .addCase(fetchProfile.rejected, (state) => {
                state.status = 'failed';
            })
            .addCase(saveProfile.pending, (state) => {
                state.saveStatus = 'saving';
            })
            .addCase(saveProfile.fulfilled, (state, action) => {
                state.saveStatus = 'idle';
                state.profile = action.payload;
            })
            .addCase(saveProfile.rejected, (state) => {
                state.saveStatus = 'failed';
            })
            .addCase(signOutUser.fulfilled, () => initialState);
    },
});

export const { saveErrorCleared } = profileSlice.actions;

export default profileSlice.reducer;
