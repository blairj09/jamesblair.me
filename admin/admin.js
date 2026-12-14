// Site admin: passkey sign-in, the admin key fallback, and passkey management.
// Talks to /api/admin.
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const next = (() => {
  const value = params.get('next') || '';
  return /^\/(?![\/\\])[\w\-./?=&%]*$/.test(value) && value.length < 300 ? value : '';
})();
const supported = Boolean(window.PublicKeyCredential && navigator.credentials);

function say(message = '', error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('is-error', error);
}

async function api(action, body) {
  const response = await fetch('/api/admin?action=' + action, body === undefined ? { cache: 'no-store' } : {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({ error: `The server answered ${response.status}.` }));
  if (!response.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: response.status });
  return data;
}

// WebAuthn speaks ArrayBuffers; the server speaks base64url JSON.
const toBuffer = (value) => {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;
};
const toBase64url = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function creationOptions(json) {
  return {
    ...json, challenge: toBuffer(json.challenge), user: { ...json.user, id: toBuffer(json.user.id) },
    excludeCredentials: (json.excludeCredentials || []).map((c) => ({ ...c, id: toBuffer(c.id) })),
  };
}
function requestOptions(json) {
  return { ...json, challenge: toBuffer(json.challenge),
    allowCredentials: (json.allowCredentials || []).map((c) => ({ ...c, id: toBuffer(c.id) })) };
}
function credentialJSON(credential) {
  const r = credential.response;
  const response = { clientDataJSON: toBase64url(r.clientDataJSON) };
  if (r.attestationObject) {
    response.attestationObject = toBase64url(r.attestationObject);
    response.transports = r.getTransports ? r.getTransports() : [];
  } else {
    response.authenticatorData = toBase64url(r.authenticatorData);
    response.signature = toBase64url(r.signature);
    if (r.userHandle) response.userHandle = toBase64url(r.userHandle);
  }
  return { id: credential.id, rawId: toBase64url(credential.rawId), type: credential.type, response,
    clientExtensionResults: credential.getClientExtensionResults ? credential.getClientExtensionResults() : {},
    authenticatorAttachment: credential.authenticatorAttachment || undefined };
}

const cancelled = (error) => error && (error.name === 'NotAllowedError' || error.name === 'AbortError');

async function passkeySignin() {
  if (!supported) return say('This browser does not support passkeys. Use the admin key.', true);
  const button = $('passkey-signin');
  button.disabled = true;
  say('');
  try {
    const options = await api('passkey-options', {});
    const credential = await navigator.credentials.get({ publicKey: requestOptions(options) });
    await api('passkey-signin', { credential: credentialJSON(credential) });
    signedIn();
  } catch (error) {
    if (cancelled(error)) say('No passkey was used. If this device does not have one yet, use the admin key.');
    else say(error.message, true);
    if (cancelled(error) || error.status === 401 || error.status === 503) $('fallback').open = true;
  } finally {
    button.disabled = false;
  }
}

async function addPasskey() {
  if (!supported) return say('This browser does not support passkeys.', true);
  say('');
  try {
    const options = await api('register-options', {});
    const credential = await navigator.credentials.create({ publicKey: creationOptions(options) });
    const name = prompt('Name this passkey so you can tell it apart later.', guessDevice()) ?? '';
    await api('register', { credential: credentialJSON(credential), name });
    say('Passkey added. Next time, sign in with it.');
    await showHome();
  } catch (error) {
    if (error.name === 'InvalidStateError') say('This device already has a passkey for the site.');
    else if (cancelled(error)) say('Adding the passkey was cancelled.');
    else say(error.message, true);
  }
}

function guessDevice() {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return 'iPhone';
  if (/iPad/.test(agent)) return 'iPad';
  if (/Android/.test(agent)) return 'Android phone';
  if (/Mac OS X/.test(agent)) return 'Mac';
  if (/Windows/.test(agent)) return 'Windows PC';
  return 'This device';
}

const when = (ms) => ms ? new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never';
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderPasskeys(passkeys) {
  const list = $('passkeys');
  list.replaceChildren();
  if (!passkeys.length) {
    list.append(el('li', 'admin-empty', 'No passkeys yet. You are using the admin key.'));
    return;
  }
  for (const passkey of passkeys) {
    const item = el('li');
    const text = el('div');
    const name = el('span', 'admin-item-name', passkey.name);
    if (passkey.backedUp) name.append(el('span', 'admin-tag', 'synced'));
    text.append(name, el('div', 'admin-item-meta', `Added ${when(passkey.createdAt)}. Last used ${when(passkey.lastUsedAt)}.`));
    const actions = el('div', 'admin-item-actions');
    const rename = el('button', 'admin-quiet admin-small', 'Rename');
    rename.type = 'button';
    rename.addEventListener('click', async () => {
      const value = prompt('New name for this passkey', passkey.name);
      if (!value) return;
      try { await api('passkey-rename', { id: passkey.id, name: value }); await showHome(); } catch (error) { say(error.message, true); }
    });
    const remove = el('button', 'admin-quiet admin-small admin-danger', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', async () => {
      if (!confirm(`Remove “${passkey.name}”? It will no longer sign in. Also delete it from your password manager.`)) return;
      try { await api('passkey-delete', { id: passkey.id }); say('Passkey removed.'); await showHome(); } catch (error) { say(error.message, true); }
    });
    actions.append(rename, remove);
    item.append(text, actions);
    list.append(item);
  }
}

function renderHistory(rows) {
  const list = $('history');
  list.replaceChildren();
  if (!rows.length) return list.append(el('li', 'admin-empty', 'Nothing yet.'));
  for (const row of rows) {
    const item = el('li');
    const how = row.method === 'passkey' ? `Passkey${row.detail ? ` (${row.detail})` : ''}` : 'Admin key';
    item.append(el('span', 'admin-item-name', how),
      el('span', 'admin-item-meta', [row.device, row.place, when(row.at)].filter(Boolean).join(' · ')));
    list.append(item);
  }
}

async function showHome() {
  const session = await api('session');
  if (!session.signedIn) return showSignin();
  $('signin').hidden = true;
  $('home').hidden = false;
  $('signout').hidden = false;
  const until = new Date(session.expiresAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  $('session-line').textContent = `Signed in with ${session.method === 'passkey' ? 'a passkey' : 'the admin key'} until ${until}.`;
  $('nudge').hidden = !(supported && session.method === 'key' && session.passkeysReady);
  $('add-passkey').hidden = !(supported && session.passkeysReady);
  try {
    const { passkeys, history } = await api('passkeys');
    renderPasskeys(passkeys);
    renderHistory(history);
  } catch (error) {
    say(error.message, true);
  }
}

function showSignin() {
  $('home').hidden = true;
  $('signout').hidden = true;
  $('signin').hidden = false;
  if (!supported) {
    $('passkey-signin').hidden = true;
    $('fallback').open = true;
  }
}

function signedIn() {
  if (next && next !== '/admin/') return location.assign(next);
  say('');
  showHome();
}

$('passkey-signin').addEventListener('click', passkeySignin);
$('add-passkey').addEventListener('click', addPasskey);
$('nudge-add').addEventListener('click', addPasskey);
$('key-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button');
  button.disabled = true;
  try {
    await api('signin', { key: $('key').value });
    $('key').value = '';
    // Coming from a tool with no passkey yet: stay here so the nudge can offer one.
    const { passkeys } = await api('session');
    if (supported && passkeys === 0) { say('Signed in. Add a passkey so next time is quicker.'); return showHome(); }
    signedIn();
  } catch (error) {
    say(error.message, true);
  } finally {
    button.disabled = false;
  }
});
$('signout').addEventListener('click', async () => {
  await api('signout', {}).catch(() => {});
  say('Signed out.');
  showSignin();
});

api('session').then((session) => {
  if (session.signedIn && next && next !== '/admin/') return location.replace(next);
  return session.signedIn ? showHome() : showSignin();
}).catch((error) => { say(error.message, true); showSignin(); });
