import {decodeReplay} from './replay.js';
import {errorMessage, initI18n, onLocaleChange, t} from './i18n.js';
import {initFeatureDrawer} from './feature-drawer.js';

initI18n();
initFeatureDrawer();

const byId = id => document.getElementById(id);
const messageError = (error, fallbackKey, variables = {}) =>
  Object.assign(new Error(fallbackKey), {i18nKey: fallbackKey, variables, cause: error});
const MAX_PUBLISH_SIZE = 4 * 1024 ** 2;
const REPLAY_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const route = location.pathname.match(/^\/replay(?:\/([a-f0-9-]{36}))?\/?$/);
const queryReplay = new URLSearchParams(location.search).get('replay');
const replayId = route ? route[1] : REPLAY_ID.test(queryReplay ?? '') ? queryReplay : null;
if (route || replayId) {
  byId('home').hidden = true;
  byId('replay').hidden = false;
  setup(replayId);
}

async function setup(id) {
  let player, bytes, generation = 0, publishing = false;
  const viewport = byId('replay-viewport');
  const fullscreen = byId('fullscreen');
  const fullscreenStatus = byId('fullscreen-status');
  const statusElement = byId('status');
  const referenceStatusElement = byId('reference-status');
  const publishStatusElement = byId('publish-status');
  let statusState = null;
  let fullscreenError = null;
  let referenceState = null;
  let publishState = null;

  function showStatus(key, variables = {}) {
    statusState = key ? {key, variables} : null;
    statusElement.textContent = statusState ? t(statusState.key, statusState.variables) : '';
  }

  function showStatusError(error, fallbackKey) {
    statusState = {error, fallbackKey};
    statusElement.textContent = errorMessage(statusState.error, statusState.fallbackKey);
  }

  function showReferenceStatus(key, variables = {}) {
    referenceState = key ? {key, variables} : null;
    referenceStatusElement.textContent = referenceState ? t(referenceState.key, referenceState.variables) : '';
  }

  function showReferenceError(error, fallbackKey) {
    referenceState = {error, fallbackKey};
    referenceStatusElement.textContent = errorMessage(referenceState.error, referenceState.fallbackKey);
  }

  const updateFullscreen = () => {
    const active = document.fullscreenElement === viewport;
    fullscreen.textContent = t(active ? 'player.exitFullscreen' : 'player.fullscreen');
    fullscreen.setAttribute('aria-pressed', String(active));
    if (fullscreenError) fullscreenStatus.textContent = t(fullscreenError);
  };
  document.addEventListener('fullscreenchange', updateFullscreen);
  fullscreen.onclick = async () => {
    fullscreenError = null;
    fullscreenStatus.hidden = true;
    try {
      if (document.fullscreenElement === viewport) await document.exitFullscreen();
      else await viewport.requestFullscreen();
    } catch {
      fullscreenError = 'player.fullscreenUnavailable';
      fullscreenStatus.textContent = t(fullscreenError);
      fullscreenStatus.hidden = false;
    }
  };

  const consent = byId('consent'), publish = byId('publish'), link = byId('link');
  function showPublishStatus(key, variables = {}) {
    publishState = key ? {key, variables} : null;
    publishStatusElement.textContent = publishState ? t(publishState.key, publishState.variables) : '';
    publishStatusElement.hidden = !publishState;
  }
  function showPublishError(error, fallbackKey, variables = {}) {
    publishState = {error, fallbackKey, variables};
    publishStatusElement.textContent = errorMessage(publishState.error, publishState.fallbackKey, publishState.variables);
    publishStatusElement.hidden = false;
  }
  const updatePublish = () => {
    publish.disabled = !bytes || bytes.length > MAX_PUBLISH_SIZE || !consent.checked || publishing;
    publish.textContent = t(publishing ? 'share.publishing' : 'share.publish');
  };
  function explainPublish() {
    if (!bytes) showPublishStatus('');
    else if (bytes.length > MAX_PUBLISH_SIZE) showPublishStatus('share.maxSize');
    else if (!consent.checked) showPublishStatus('share.confirm');
    else showPublishStatus('');
    updatePublish();
  }
  consent.onchange = explainPublish;

  async function load(source, local) {
    const current = ++generation;
    showStatus('replay.loading');
    try {
      const file = await source();
      const data = await decodeReplay(file);
      const {createPlayer} = await import('./player.js');
      if (current !== generation) return;
      resetReference();
      player?.dispose();
      player = null;
      byId('player').hidden = false;
      player = createPlayer(data);
      bytes = local ? file : null;
      consent.checked = false;
      byId('consentLabel').hidden = publish.hidden = !local;
      link.hidden = true;
      showStatus(data.truncated ? 'replay.incomplete' : '');
      explainPublish();
    } catch (error) {
      if (current !== generation) return;
      if (!player) byId('player').hidden = true;
      showStatusError(error, 'replay.invalidArchive');
    }
  }

  byId('file').onchange = event => {
    const file = event.target.files[0];
    if (file) load(async () => {
      if (file.size > 10 * 1024 ** 2) throw messageError(null, 'replay.fileTooLarge');
      return new Uint8Array(await file.arrayBuffer());
    }, true);
  };
  const referenceInput = byId('reference-file');
  const removeReference = byId('remove-reference');
  let referenceRequest = 0;
  function resetReference() {
    referenceRequest++;
    referenceInput.value = '';
    showReferenceStatus('');
    byId('comparison-results').hidden = removeReference.hidden = true;
  }
  removeReference.onclick = () => {
    resetReference();
    player?.setReference(null);
  };
  referenceInput.onchange = async () => {
    const file = referenceInput.files[0];
    const target = player;
    const request = ++referenceRequest;
    if (!file || !target) return;
    showReferenceStatus('comparison.loadingB');
    try {
      if (file.size > 10 * 1024 ** 2) throw messageError(null, 'replay.fileTooLarge');
      const data = await decodeReplay(new Uint8Array(await file.arrayBuffer()));
      if (request !== referenceRequest || player !== target) return;
      target.setReference(data);
      removeReference.hidden = false;
      showReferenceStatus(data.truncated ? 'comparison.incompleteB' : '');
    } catch (error) {
      if (request === referenceRequest && player === target) {
        showReferenceError(error, 'comparison.invalidB');
      }
    }
  };
  publish.onclick = async () => {
    const current = generation;
    publishing = true;
    updatePublish();
    showPublishStatus('share.uploading');
    try {
      const response = await fetch('/api/replay', {
        method: 'POST',
        headers: {'Content-Type': 'application/octet-stream'},
        body: bytes,
        signal: AbortSignal.timeout(30000)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !REPLAY_ID.test(result.id ?? '')) {
        const codes = {
          STORAGE_UNAVAILABLE: 'share.storageUnavailable',
          TOO_LARGE: 'share.tooLarge',
          INVALID_ARCHIVE: 'share.invalidArchive',
          STORAGE_ERROR: 'share.storageError'
        };
        if (codes[result.code]) throw messageError(null, codes[result.code]);
        const notDeployed = response.status === 404 || response.status === 405 || response.ok;
        if (notDeployed) throw messageError(null, 'share.apiUnavailable');
        if (response.status === 413) throw messageError(null, 'share.tooLarge');
        throw messageError(null, 'share.failedHttp', {status: response.status});
      }
      if (current !== generation) return;
      link.href = '/replay/' + result.id;
      link.textContent = link.href;
      link.hidden = false;
      showPublishStatus('share.published');
    } catch (error) {
      if (current !== generation) return;
      if (error.name === 'TimeoutError') showPublishError(error, 'share.timeout');
      else showPublishError(error, 'share.storageError');
    } finally {
      publishing = false;
      updatePublish();
    }
  };

  onLocaleChange(() => {
    updateFullscreen();
    if (statusState) statusElement.textContent = statusState.key
      ? t(statusState.key, statusState.variables) : errorMessage(statusState.error, statusState.fallbackKey);
    if (referenceState) referenceStatusElement.textContent = referenceState.key
      ? t(referenceState.key, referenceState.variables) : errorMessage(referenceState.error, referenceState.fallbackKey);
    if (publishState) publishStatusElement.textContent = publishState.key
      ? t(publishState.key, publishState.variables)
      : errorMessage(publishState.error, publishState.fallbackKey, publishState.variables);
    updatePublish();
  });

  if (id) await load(async () => {
    const response = await fetch('/api/replay?id=' + id);
    if (!response.ok) throw messageError(null, response.status === 404 ? 'replay.notFound' : 'replay.unavailable');
    return new Uint8Array(await response.arrayBuffer());
  }, false);
}
