const API_URL =
  import.meta.env.VITE_SERVER_URL ||
  "http://localhost:5000";

async function authRequest(path, options = {}) {
  const response = await fetch(
    `${API_URL}/api/auth${path}`,
    {
      ...options,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...options.headers,
      },
    }
  );

  const result = await response.json().catch(() => null);

  if (!response.ok) {
    const error = new Error(
      result?.message || "Authentication request failed"
    );

    error.status = response.status;
    throw error;
  }

  return result?.data;
}

export function loginUser(email, password) {
  return authRequest("/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function registerUser(name, email, password) {
  return authRequest("/register", {
    method: "POST",
    body: JSON.stringify({ name, email, password }),
  });
}

export function logoutUser() {
  return authRequest("/logout", {
    method: "POST",
  });
}

export function getCurrentUser() {
  return authRequest("/me", {
    method: "GET",
  });
}
export function getUsers() {
  return authRequest("/users");
}

export function updateUserStatus(userId, isActive) {
  return authRequest(
    `/users/${encodeURIComponent(userId)}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({ isActive }),
    }
  );
}