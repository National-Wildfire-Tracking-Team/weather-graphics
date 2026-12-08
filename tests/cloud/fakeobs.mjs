/* Simulated OBS (WebSocket v5) for the OBS bridge e2e suites: auth, scenes, inputs, scene items, transforms, input
   settings, scene / scene-item removal. Like OBS, an input that no scene uses any more is released (deleted), except
   audio / global inputs that never had a scene item (they live outside scenes). Canvas 1280×720. */
import { createHash } from 'node:crypto';
export const OBS_PW = 'obs-scenes-secret';
const sha64 = s => createHash('sha256').update(s).digest('base64');
let nextId = 100;
export const obs = { program: 'Cam', preview: null, studio: false, requests: [], log: [],
  inputs: [{ inputName: 'Logitech Webcam', inputKind: 'dshow_input', settings: { video_device_id: 'logi' }, placed: true }, { inputName: 'Desktop audio', inputKind: 'wasapi_output_capture', settings: {} }],
  scenes: [{ sceneName: 'Cam', items: [{ sceneItemId: 1, sourceName: 'Logitech Webcam', sceneItemEnabled: true, sceneItemIndex: 0 }] }] };

// OBS releases an input once its last scene item is gone (inputs never placed in a scene, e.g. global audio, stay).
function gc() {
  const used = new Set(obs.scenes.flatMap(s => s.items.map(i => i.sourceName)));
  obs.inputs = obs.inputs.filter(i => used.has(i.inputName) || !i.placed);
}
const input = n => obs.inputs.find(i => i.inputName === n), scn = n => obs.scenes.find(s => s.sceneName === n);
export function fakeObs(ws) {
  const salt = 'c2FsdA==', challenge = 'Y2hhbGxlbmdl', expect = sha64(sha64(OBS_PW + salt) + challenge);
  let ident = false; const send = o => ws.send(JSON.stringify(o)), ev = (eventType, eventData) => send({ op: 5, d: { eventType, eventIntent: 4, eventData } });
  send({ op: 0, d: { obsWebSocketVersion: '5.5.4', rpcVersion: 1, authentication: { challenge, salt } } });
  ws.onMessage(raw => {
    const m = JSON.parse(raw);
    if (m.op === 1) { if (m.d.authentication !== expect) { ws.close({ code: 4009, reason: 'Authentication failed.' }); return; } ident = true; send({ op: 2, d: { negotiatedRpcVersion: 1 } }); return; }
    if (m.op !== 6 || !ident) return;
    const { requestType: t, requestId, requestData: q } = m.d; obs.requests.push(t); obs.log.push({ t, q });
    const ok = d => send({ op: 7, d: { requestType: t, requestId, requestStatus: { result: true, code: 100 }, responseData: d || {} } });
    const bad = (code, comment) => send({ op: 7, d: { requestType: t, requestId, requestStatus: { result: false, code, comment } } });
    if (t === 'GetVersion') return ok({ obsVersion: '31.0.0', obsWebSocketVersion: '5.5.4' });
    if (t === 'GetSceneList') return ok({ currentProgramSceneName: obs.program, currentPreviewSceneName: obs.studio ? obs.preview : null, scenes: obs.scenes.map((s, i) => ({ sceneName: s.sceneName, sceneIndex: obs.scenes.length - 1 - i })) });
    if (t === 'GetSceneItemList') return scn(q.sceneName) ? ok({ sceneItems: scn(q.sceneName).items }) : bad(600, 'No source was found');
    if (t === 'GetStudioModeEnabled') return ok({ studioModeEnabled: obs.studio });
    if (t === 'GetStreamStatus' || t === 'GetRecordStatus') return ok({ outputActive: false });
    if (t === 'GetVideoSettings') return ok({ baseWidth: 1280, baseHeight: 720, outputWidth: 1280, outputHeight: 720, fpsNumerator: 30, fpsDenominator: 1 });
    if (t === 'GetInputList') return ok({ inputs: obs.inputs.map(i => ({ inputName: i.inputName, inputKind: i.inputKind, unversionedInputKind: i.inputKind })) });
    if (t === 'GetInputKindList') return ok({ inputKinds: ['browser_source', 'color_source_v3', 'ffmpeg_source', 'dshow_input', 'wasapi_output_capture'] });
    if (t === 'CreateScene') { if (scn(q.sceneName)) return bad(601, 'A source already exists by that scene name.'); obs.scenes.unshift({ sceneName: q.sceneName, items: [] }); ok({ sceneUuid: 'u' + nextId++ }); return ev('SceneCreated', { sceneName: q.sceneName, isGroup: false }); }
    if (t === 'CreateInput') {
      if (input(q.inputName)) return bad(601, 'A source already exists by that input name.'); const s = scn(q.sceneName); if (!s) return bad(600, 'No source was found');
      obs.inputs.push({ inputName: q.inputName, inputKind: q.inputKind, settings: q.inputSettings || {} }); const id = nextId++;
      obs.inputs[obs.inputs.length - 1].placed = true; s.items.push({ sceneItemId: id, sourceName: q.inputName, sceneItemEnabled: q.sceneItemEnabled !== false, sceneItemIndex: s.items.length }); return ok({ sceneItemId: id, inputUuid: 'i' + id });
    }
    if (t === 'CreateSceneItem') { const s = scn(q.sceneName); if (!s || !input(q.sourceName)) return bad(600, 'No source was found'); const id = nextId++; input(q.sourceName).placed = true; s.items.push({ sceneItemId: id, sourceName: q.sourceName, sceneItemEnabled: true, sceneItemIndex: s.items.length }); return ok({ sceneItemId: id }); }
    if (t === 'SetSceneItemTransform') { const it = scn(q.sceneName) && scn(q.sceneName).items.find(i => i.sceneItemId === q.sceneItemId); if (!it) return bad(600, 'No scene items were found'); it.transform = q.sceneItemTransform; return ok(); }
    if (t === 'SetSceneItemEnabled') { const it = scn(q.sceneName) && scn(q.sceneName).items.find(i => i.sceneItemId === q.sceneItemId); if (!it) return bad(600, 'No scene items were found'); it.sceneItemEnabled = q.sceneItemEnabled; ok(); return ev('SceneItemEnableStateChanged', { sceneName: q.sceneName, sceneItemId: q.sceneItemId, sceneItemEnabled: q.sceneItemEnabled }); }
    if (t === 'SetInputSettings') { const i = input(q.inputName); if (!i) return bad(600, 'No source was found'); i.settings = q.overlay === false ? q.inputSettings : Object.assign({}, i.settings, q.inputSettings); return ok(); }
    if (t === 'GetInputSettings') { const i = input(q.inputName); return i ? ok({ inputSettings: i.settings, inputKind: i.inputKind }) : bad(600, 'No source was found'); }
    if (t === 'GetInputPropertiesListPropertyItems') return input(q.inputName) ? ok({ propertyItems: [{ itemName: 'Logitech C920', itemValue: 'logi', itemEnabled: true }, { itemName: 'Elgato Cam Link 4K', itemValue: 'elgato', itemEnabled: true }] }) : bad(600, 'No source was found');
    if (t === 'RemoveScene') {
      const s = scn(q.sceneName); if (!s) return bad(600, 'No source was found');
      obs.scenes = obs.scenes.filter(x => x !== s); gc(); ok(); return ev('SceneRemoved', { sceneName: q.sceneName, isGroup: false });
    }
    if (t === 'RemoveSceneItem') {
      const s = scn(q.sceneName), it = s && s.items.find(i => i.sceneItemId === q.sceneItemId); if (!it) return bad(600, 'No scene items were found');
      s.items = s.items.filter(i => i !== it); gc(); ok(); return ev('SceneItemRemoved', { sceneName: q.sceneName, sceneItemId: q.sceneItemId });
    }
    if (t === 'SetCurrentProgramScene') { if (!scn(q.sceneName)) return bad(600, 'No source was found'); obs.program = q.sceneName; ok(); return ev('CurrentProgramSceneChanged', { sceneName: q.sceneName }); }
    if (t === 'SetCurrentPreviewScene') { if (!obs.studio) return bad(506, 'Studio mode is not active'); if (!scn(q.sceneName)) return bad(600, 'No source was found'); obs.preview = q.sceneName; ok(); return ev('CurrentPreviewSceneChanged', { sceneName: q.sceneName }); }
    bad(204, 'not simulated');
  });
}
