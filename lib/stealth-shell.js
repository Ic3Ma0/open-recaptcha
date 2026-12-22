(() => {
  const nativeToString = Function.prototype.toString;
  const fakeFns = new WeakSet();
  const mark = (fn) => { try { fakeFns.add(fn); } catch (e) {} return fn; };
  const fakeToString = mark(function () {
    if (fakeFns.has(this)) {
      const n = this.name ? ' ' + this.name : ' ';
      return 'function' + n + '() { [native code] }';
    }
    return nativeToString.call(this);
  });
  try { Object.defineProperty(fakeToString, 'name', { value: 'toString', configurable: true }); } catch (e) {}
  try { Object.defineProperty(Function.prototype, 'toString', { value: fakeToString, writable: true, configurable: true }); } catch (e) {}

  const nameFn = (fn, name) => { try { Object.defineProperty(fn, 'name', { value: name, configurable: true }); } catch (e) {} return mark(fn); };
  const defineGetter = (obj, key, name, getter, enumerable) => {
    try { Object.defineProperty(obj, key, { get: nameFn(getter, name), configurable: true, enumerable: !!enumerable }); return true; } catch (e) { return false; }
  };
  const inIframe = window.top !== window;

  const pluginProto = Object.getPrototypeOf(navigator.plugins);
  const mimeProto = Object.getPrototypeOf(navigator.mimeTypes);
  const PluginCtor = typeof Plugin === 'function' ? Plugin : null;
  const MimeCtor = typeof MimeType === 'function' ? MimeType : null;
  const pluginMeta = new WeakMap();
  const mimeMeta = new WeakMap();
  const pluginNames = ['PDF Viewer', 'Chrome PDF Viewer', 'Chromium PDF Viewer', 'Microsoft Edge PDF Viewer', 'WebKit built-in PDF'];
  const mimeDefs = [
    { type: 'application/pdf', suffixes: 'pdf' },
    { type: 'text/pdf', suffixes: 'pdf' }
  ];

  const plugins = pluginNames.map((name) => {
    const p = PluginCtor ? Object.create(PluginCtor.prototype) : Object.create(Object.prototype);
    pluginMeta.set(p, { name, filename: 'internal-pdf-viewer', description: 'Portable Document Format', length: mimeDefs.length });
    return p;
  });
  const mimeTypes = mimeDefs.map((d) => {
    const m = MimeCtor ? Object.create(MimeCtor.prototype) : Object.create(Object.prototype);
    mimeMeta.set(m, { type: d.type, suffixes: d.suffixes, description: 'Portable Document Format', enabledPlugin: plugins[0] });
    return m;
  });

  let pluginProtoOk = true;
  const protoGetter = (ctor, key) => {
    if (!ctor) return false;
    try {
      Object.defineProperty(ctor.prototype, key, {
        get: nameFn(function () {
          const meta = ctor === PluginCtor ? pluginMeta.get(this) : mimeMeta.get(this);
          return meta ? meta[key] : undefined;
        }, 'get ' + key),
        configurable: true,
        enumerable: false
      });
      return true;
    } catch (e) { return false; }
  };
  if (PluginCtor) for (const k of ['name', 'filename', 'description']) pluginProtoOk = protoGetter(PluginCtor, k) && pluginProtoOk;
  if (MimeCtor) for (const k of ['type', 'suffixes', 'description', 'enabledPlugin']) protoGetter(MimeCtor, k);

  for (const p of plugins) {
    for (let i = 0; i < mimeTypes.length; i++) Object.defineProperty(p, i, { value: mimeTypes[i], enumerable: true, configurable: true });
    Object.defineProperty(p, 'length', { value: mimeDefs.length, enumerable: false, configurable: true });
    if (!pluginProtoOk) {
      const meta = pluginMeta.get(p);
      for (const k of ['name', 'filename', 'description']) Object.defineProperty(p, k, { value: meta[k], enumerable: false, configurable: true });
    }
  }

  const pluginArray = Object.create(pluginProto);
  for (let i = 0; i < plugins.length; i++) Object.defineProperty(pluginArray, i, { value: plugins[i], enumerable: true, configurable: true });
  Object.defineProperty(pluginArray, 'length', { value: plugins.length, enumerable: false, configurable: true });

  const mimeArray = Object.create(mimeProto);
  for (let i = 0; i < mimeTypes.length; i++) Object.defineProperty(mimeArray, i, { value: mimeTypes[i], enumerable: true, configurable: true });
  Object.defineProperty(mimeArray, 'length', { value: mimeTypes.length, enumerable: false, configurable: true });

  // 补全 WebIDL 方法，避免 navigator.plugins.item()/namedItem() 在伪造对象上抛 Illegal invocation
  const listMeta = new WeakMap();
  for (const p of plugins) pluginMeta.get(p).mimes = mimeTypes.slice();
  listMeta.set(pluginArray, { items: plugins });
  listMeta.set(mimeArray, { items: mimeTypes });
  const defineMethod = (proto, name, fn) => {
    try { Object.defineProperty(proto, name, { value: nameFn(fn, name), writable: true, configurable: true, enumerable: true }); } catch (e) {}
  };
  const getList = (self) => {
    const m = listMeta.get(self);
    if (!m) throw new TypeError('Illegal invocation');
    return m.items;
  };
  const findNamed = (items, key, name) => {
    for (const it of items) {
      const meta = pluginMeta.get(it) || mimeMeta.get(it);
      if (meta && meta[key] === name) return it;
    }
    return null;
  };
  if (PluginCtor) {
    defineMethod(PluginCtor.prototype, 'item', function (index) {
      const meta = pluginMeta.get(this);
      if (!meta) throw new TypeError('Illegal invocation');
      return meta.mimes[Number(index)] || null;
    });
    defineMethod(PluginCtor.prototype, 'namedItem', function (name) {
      const meta = pluginMeta.get(this);
      if (!meta) throw new TypeError('Illegal invocation');
      return meta.mimes.find((m) => mimeMeta.get(m).type === String(name)) || null;
    });
  }
  defineMethod(pluginProto, 'item', function (index) { return getList(this)[Number(index)] || null; });
  defineMethod(pluginProto, 'namedItem', function (name) { return findNamed(getList(this), 'name', String(name)); });
  defineMethod(pluginProto, 'refresh', function () { getList(this); });
  defineMethod(mimeProto, 'item', function (index) { return getList(this)[Number(index)] || null; });
  defineMethod(mimeProto, 'namedItem', function (name) { return findNamed(getList(this), 'type', String(name)); });

  defineGetter(Navigator.prototype, 'plugins', 'get plugins', function () { return pluginArray; });
  defineGetter(Navigator.prototype, 'mimeTypes', 'get mimeTypes', function () { return mimeArray; });
  defineGetter(Navigator.prototype, 'pdfViewerEnabled', 'get pdfViewerEnabled', function () { return true; });
  defineGetter(Navigator.prototype, 'webdriver', 'get webdriver', function () { return false; }, true);

  const timing = performance.timing || {};
  const navStart = timing.navigationStart || Date.now();
  const loadEnd = timing.loadEventEnd || (navStart + 1000);
  const app = {
    isInstalled: false,
    getDetails: nameFn(function () { return null; }, 'getDetails'),
    getIsInstalled: nameFn(function () { return false; }, 'getIsInstalled'),
    installState: nameFn(function () { return 'disabled'; }, 'installState'),
    runningState: nameFn(function () { return 'cannot_run'; }, 'runningState'),
    InstallState: { DISABLED: 'disabled' },
    RunningState: { CANNOT_RUN: 'cannot_run' }
  };
  const chromeObj = {
    loadTimes: nameFn(function () {
      return {
        requestTime: navStart / 1000,
        startLoadTime: navStart / 1000,
        commitLoadTime: (timing.responseStart || navStart) / 1000,
        finishDocumentLoadTime: (timing.domContentLoadedEventEnd || loadEnd) / 1000,
        finishLoadTime: loadEnd / 1000,
        firstPaintTime: (timing.responseEnd || navStart) / 1000,
        firstPaintAfterLoadTime: 0,
        navigationType: 'Other',
        wasFetchedViaSpdy: true,
        wasNpnNegotiated: true,
        npnNegotiatedProtocol: 'h2',
        wasAlternateProtocolAvailable: false,
        connectionInfo: 'h2'
      };
    }, ''),
    csi: nameFn(function () {
      return { startE: Math.round(performance.timeOrigin || navStart), onloadT: Math.round(loadEnd), pageT: performance.now(), tran: 15 };
    }, ''),
    app,
    runtime: {
      id: undefined,
      dynamicId: undefined,
      connect: nameFn(function () { throw new Error('Could not establish connection. Receiving end does not exist.'); }, 'connect'),
      sendMessage: nameFn(function () { throw new Error('Could not establish connection. Receiving end does not exist.'); }, 'sendMessage'),
      ContextType: { TAB: 'TAB', POPUP: 'POPUP', BACKGROUND: 'BACKGROUND', OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT', SIDE_PANEL: 'SIDE_PANEL' },
      OnInstalledReason: { INSTALL: 'install', UPDATE: 'update', CHROME_UPDATE: 'chrome_update', SHARED_MODULE_UPDATE: 'shared_module_update' },
      OnLoadedReason: { DOCUMENT_LOAD: 'document_load' },
      OnRestartRequiredReason: { APP_UPDATE: 'app_update', OS_UPDATE: 'os_update', PERIODIC: 'periodic' },
      PlatformArch: { ARM: 'arm', ARM64: 'arm64', X86_32: 'x86-32', X86_64: 'x86-64', MIPS: 'mips', MIPS64: 'mips64' },
      PlatformNaclArch: { ARM: 'arm', X86_32: 'x86-32', X86_64: 'x86-64', MIPS: 'mips', MIPS64: 'mips64' },
      PlatformOs: { ANDROID: 'android', CROS: 'cros', LINUX: 'linux', MAC: 'mac', OPENBSD: 'openbsd', WIN: 'win' },
      RequestUpdateCheckStatus: { THROTTLED: 'throttled', NO_UPDATE: 'no_update', UPDATE_AVAILABLE: 'update_available' }
    }
  };
  try { Object.defineProperty(window, 'chrome', { value: chromeObj, writable: true, configurable: true, enumerable: true }); } catch (e) {}

  if (!inIframe && typeof Notification === 'function') {
    defineGetter(Notification, 'permission', 'get permission', function () { return 'denied'; }, true);
  }

  if (inIframe && typeof Permissions === 'function' && Permissions.prototype.query) {
    const origQuery = Permissions.prototype.query;
    const query = nameFn(function (desc) {
      if (desc && desc.name === 'notifications') return Promise.resolve({ state: 'denied', onchange: null });
      return origQuery.call(this, desc);
    }, 'query');
    try { Object.defineProperty(Permissions.prototype, 'query', { value: query, writable: true, configurable: true }); } catch (e) {}
  }

  defineGetter(window, 'outerWidth', 'get outerWidth', function () { return 1280; }, true);
  defineGetter(window, 'outerHeight', 'get outerHeight', function () { return 900; }, true);
  defineGetter(window, 'screenX', 'get screenX', function () { return 22; }, true);
  defineGetter(window, 'screenY', 'get screenY', function () { return 22; }, true);

  // 伪造与真实无权限 Chrome 一致的设备列表（3 个空字段设备），但避免真正触发 VideoCaptureService 工具进程（常驻 ~50MB）
  const makeDevice = (kind) => {
    const InputProto = typeof InputDeviceInfo === 'function' ? InputDeviceInfo.prototype : null;
    const MediaProto = typeof MediaDeviceInfo === 'function' ? MediaDeviceInfo.prototype : null;
    const isInput = kind !== 'audiooutput';
    const proto = isInput ? (InputProto || MediaProto) : MediaProto;
    const o = proto ? Object.create(proto) : {};
    const def = (key, value) => { try { Object.defineProperty(o, key, { value, enumerable: false, configurable: true }); } catch (e) {} };
    def('deviceId', ''); def('kind', kind); def('label', ''); def('groupId', '');
    def('toJSON', nameFn(function toJSON() { return { deviceId: '', kind, label: '', groupId: '' }; }, 'toJSON'));
    if (isInput && proto === InputProto) def('getCapabilities', nameFn(function getCapabilities() { return {}; }, 'getCapabilities'));
    def(Symbol.toStringTag, isInput ? 'InputDeviceInfo' : 'MediaDeviceInfo');
    return o;
  };
  try {
    const md = navigator.mediaDevices;
    if (md && typeof md.enumerateDevices === 'function') {
      const fake = [makeDevice('audioinput'), makeDevice('videoinput'), makeDevice('audiooutput')];
      const enumerateDevices = nameFn(function enumerateDevices() { return Promise.resolve(fake.slice()); }, 'enumerateDevices');
      try { Object.defineProperty(md, 'enumerateDevices', { value: enumerateDevices, writable: true, configurable: true }); } catch (e) {}
    }
    if (md && typeof md.getUserMedia === 'function') {
      const getUserMedia = nameFn(function getUserMedia() {
        return Promise.reject(new DOMException('Requested device not found', 'NotFoundError'));
      }, 'getUserMedia');
      try { Object.defineProperty(md, 'getUserMedia', { value: getUserMedia, writable: true, configurable: true }); } catch (e) {}
    }
  } catch (e) {}

  if (typeof NetworkInformation === 'function') {
    defineGetter(NetworkInformation.prototype, 'rtt', 'get rtt', function () { return 100; }, true);
    defineGetter(NetworkInformation.prototype, 'downlink', 'get downlink', function () { return 1.45; }, true);
  }
})();