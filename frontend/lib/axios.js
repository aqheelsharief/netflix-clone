import axios from "axios";

const axiosInstance = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api",
});

// Everything the app keeps about a login. One list, so logout / expiry never leave leftovers.
const AUTH_KEYS = ["token", "user", "profiles", "selectedProfile", "sessionId"];
export const clearAuthStorage = () => {
  if (typeof window === "undefined") return;
  try {
    AUTH_KEYS.forEach((key) => localStorage.removeItem(key));
  } catch {
    /* storage can be blocked (private mode): nothing to clear */
  }
};

axiosInstance.interceptors.request.use(
  (config) => {
    if (typeof window !== "undefined") {
      const token = localStorage.getItem("token");
      if (token) {
        config.headers["Authorization"] = `Bearer ${token}`;
      }
    }
    if (config.data instanceof FormData) {
      delete config.headers["Content-Type"];
      delete config.headers["content-type"];
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  },
);

// Server codes that mean "this login is over": go to /login.
const SESSION_ENDED_CODES = [
  "SESSION_REQUIRED",
  "SESSION_REVOKED",
  "SESSION_EXPIRED",
  "UNAUTHENTICATED",
];

// A 401 from these calls is an answer for the page that made it (wrong password, bad link,
// our own logout), not a reason to wipe the login and reload.
const NO_REDIRECT_URLS = [
  "/auth/login",
  "/auth/register",
  "/auth/logout",
  "/auth/reset-password",
  "/security/revoke",
];

// Ten requests can fail with 401 at the same moment: redirect once, not ten times.
let redirecting = false;

axiosInstance.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const code = error.response?.data?.code;
    const url = error.config?.url || "";
    const skip = NO_REDIRECT_URLS.some((path) => url.includes(path));

    if (status === 401 && !skip && SESSION_ENDED_CODES.includes(code) && typeof window !== "undefined") {
      clearAuthStorage();
      if (!redirecting && window.location.pathname !== "/login") {
        redirecting = true;
        const reason = code === "SESSION_REVOKED" ? "revoked" : "expired";
        window.location.href = `/login?reason=${reason}`;
      }
    }
    return Promise.reject(error);
  },
);

export default axiosInstance;
