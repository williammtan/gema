// Web stand-in for the keychain, used by the browser demo. A link of the form
// https://host/#token=… connects to the server that served the page.
export async function getItemAsync(key: string) {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  if (token) {
    const value = JSON.stringify({ url: window.location.origin, token });
    localStorage.setItem(key, value);
    history.replaceState(null, '', window.location.pathname);
    return value;
  }
  return localStorage.getItem(key);
}

export async function setItemAsync(key: string, value: string) {
  localStorage.setItem(key, value);
}

export async function deleteItemAsync(key: string) {
  localStorage.removeItem(key);
}
