export async function authenticatedFetch(
  url,
  options = {}
) {
  const response = await fetch(url, {
    ...options,
    credentials: "include",
  });

  if (response.status === 401) {
    window.dispatchEvent(
      new Event("nexusflow:session-expired")
    );
  }

  return response;
}