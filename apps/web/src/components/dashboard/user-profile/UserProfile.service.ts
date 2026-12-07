import axios from "axios";

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

const API_ORIGIN = API_URL.replace(/\/api\/?$/, "");

const getAuthHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
});

export const UserProfileService = {
  // Update basic profile
  updateProfile(
    token: string,
    data: {
      fullName: string;
      email: string;
    },
  ) {
    return axios.patch(`${API_URL}/auth/profile`, data, {
      headers: getAuthHeaders(token),
    });
  },

  // Update WhatsApp number
  updatePhoneNumber(token: string, phoneNumber: string) {
    return axios.patch(
      `${API_URL}/auth/profile/phone`,
      { phoneNumber },
      {
        headers: getAuthHeaders(token),
      },
    );
  },

  // Send OTP
  sendPhoneOtp(token: string) {
    return axios.post(
      `${API_URL}/auth/profile/phone/send-otp`,
      {},
      {
        headers: getAuthHeaders(token),
      },
    );
  },

  // Verify OTP
  verifyPhoneOtp(token: string, otp: string) {
    return axios.post(
      `${API_URL}/auth/profile/phone/verify-otp`,
      { otp },
      {
        headers: getAuthHeaders(token),
      },
    );
  },

  // Fetch current user profile
  getCurrentProfile(token: string) {
    return axios.get(`${API_URL}/auth/me`, {
      headers: getAuthHeaders(token),
    });
  },

  // Change Password
  changePassword(
    token: string,
    data: {
      currentPassword: string;
      newPassword: string;
    },
  ) {
    return axios.patch(`${API_URL}/auth/change-password`, data, {
      headers: getAuthHeaders(token),
    });
  },

  getProfilePhotoUrl(path: string | null) {
    if (!path) return null;

    if (path.startsWith("http://") || path.startsWith("https://")) {
      return path;
    }

    return `${API_ORIGIN}${path}`;
  },

  uploadProfilePhoto(token: string, file: File) {
    const formData = new FormData();
    formData.append("file", file);

    return axios.post(`${API_URL}/auth/profile/photo`, formData, {
      headers: getAuthHeaders(token),
    });
  },

  deleteProfilePhoto(token: string) {
    return axios.delete(`${API_URL}/auth/profile/photo`, {
      headers: getAuthHeaders(token),
    });
  },
};
