import axios from 'axios';

const REQUEST_TIMEOUT_MS = 30000;
const TIMEOUT_MESSAGE = 'Quá thời gian chờ khi tải ảnh lên. Vui lòng thử lại.';

export const httpClient = axios.create({ timeout: REQUEST_TIMEOUT_MS });

export const postFormData = async <T>(url: string, formData: FormData, failureMessage: string): Promise<T> => {
    try {
        const response = await httpClient.post<T>(url, formData);
        return response.data;
    } catch (error) {
        if (axios.isAxiosError(error) && error.code === 'ECONNABORTED') throw new Error(TIMEOUT_MESSAGE, { cause: error });
        throw new Error(failureMessage, { cause: error });
    }
};
