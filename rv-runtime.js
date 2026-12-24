/* RideView site runtime: renders the page components and keeps them updated. */
(function () {
  'use strict';
  var DEFS = {};
  var CLASSES = {};
  var HEAD_DONE = {};

  function DCLogic(props) {
    this.props = props || {};
    this.state = this.state || {};
  }
  DCLogic.prototype.setState = function (partial, cb) {
    var next = typeof partial === 'function' ? partial(this.state, this.props) : partial;
    this.state = Object.assign({}, this.state, next || {});
    if (this.__inst) this.__inst.schedule(cb);
    else if (cb) cb();
  };

  function define(name, def) { DEFS[name] = def; }

  function getClass(name) {
    if (!CLASSES[name]) {
      var def = DEFS[name];
      CLASSES[name] = def.code(DCLogic);
      var tpl = document.createElement('template');
      tpl.innerHTML = def.template;
      def.tplNodes = Array.prototype.filter.call(tpl.content.childNodes, function (n) {
        return n.nodeType === 1 || (n.nodeType === 3 && n.nodeValue.trim());
      });
    }
    return CLASSES[name];
  }

  function injectHead(name) {
    if (HEAD_DONE[name]) return;
    HEAD_DONE[name] = true;
    var def = DEFS[name];
    if (!def.helmet) return;
    var box = document.createElement('div');
    box.innerHTML = def.helmet;
    Array.prototype.slice.call(box.childNodes).forEach(function (n) {
      if (n.nodeType !== 1) return;
      if (n.tagName === 'LINK') {
        var href = n.getAttribute('href');
        if (document.head.querySelector('link[href="' + href + '"]')) return;
      }
      document.head.appendChild(n);
    });
  }

  /* ---------- holes ---------- */
  var HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  var ONE = /^\{\{\s*([^}]+?)\s*\}\}$/;

  function lookup(expr, scope) {
    if (expr === 'true') return true;
    if (expr === 'false') return false;
    if (expr === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(expr)) return Number(expr);
    var parts = expr.split('.');
    var v;
    for (var i = scope.length - 1; i >= 0; i--) {
      if (scope[i] && Object.prototype.hasOwnProperty.call(scope[i], parts[0])) { v = scope[i][parts[0]]; break; }
    }
    for (var j = 1; j < parts.length; j++) { if (v == null) return undefined; v = v[parts[j]]; }
    return v;
  }
  function value(str, scope) {
    var m = ONE.exec(str);
    if (m) return lookup(m[1], scope);
    return str.replace(HOLE, function (_, e) { var v = lookup(e, scope); return v == null ? '' : String(v); });
  }

  /* ---------- template -> virtual tree ---------- */
  function build(nodes, scope, out) {
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.nodeType === 3) {
        if (n.nodeValue.indexOf('{{') < 0) out.push({ t: 'text', v: n.nodeValue });
        else out.push({ t: 'text', v: value(n.nodeValue, scope) });
        continue;
      }
      if (n.nodeType !== 1) continue;
      var tag = n.localName;
      if (tag === 'sc-if') {
        if (value(n.getAttribute('value') || '', scope)) build(n.childNodes, scope, out);
        continue;
      }
      if (tag === 'sc-for') {
        var list = value(n.getAttribute('list') || '', scope) || [];
        var as = n.getAttribute('as') || 'item';
        for (var k = 0; k < list.length; k++) {
          var frame = {}; frame[as] = list[k];
          build(n.childNodes, scope.concat([frame]), out);
        }
        continue;
      }
      if (tag === 'dc-import') {
        var props = {};
        Array.prototype.forEach.call(n.attributes, function (a) {
          if (a.name === 'name' || a.name.indexOf('hint-') === 0) return;
          props[a.name] = value(a.value, scope);
        });
        out.push({ t: 'comp', name: n.getAttribute('name'), props: props });
        continue;
      }
      if (tag === 'helmet') continue;
      var vn = { t: 'el', tag: tag, ns: n.namespaceURI, attrs: {}, on: {}, ref: null, kids: [] };
      for (var a = 0; a < n.attributes.length; a++) {
        var at = n.attributes[a];
        var name = at.name;
        if (name.indexOf('hint-') === 0) continue;
        if (at.value.indexOf('{{') < 0) {
          if (/^on/.test(name) && name.length > 2) continue;
          vn.attrs[name] = at.value;
          continue;
        }
        var v = value(at.value, scope);
        if (name === 'ref') { vn.ref = v; continue; }
        if (/^on[a-z]+$/.test(name)) { if (typeof v === 'function') vn.on[name.slice(2)] = v; continue; }
        if (v === true) vn.attrs[name] = /^aria-/.test(name) ? 'true' : '';
        else if (v === false || v == null) { if (/^aria-/.test(name) && v === false) vn.attrs[name] = 'false'; }
        else vn.attrs[name] = String(v);
      }
      build(tag === 'template' ? n.content.childNodes : n.childNodes, scope, vn.kids);
      out.push(vn);
    }
    return out;
  }

  /* ---------- real DOM ---------- */
  function create(vn) {
    if (vn.t === 'text') return document.createTextNode(vn.v);
    if (vn.t === 'comp') return new Instance(vn.name, vn.props).mountEl();
    var el = vn.ns && vn.ns !== 'http://www.w3.org/1999/xhtml'
      ? document.createElementNS(vn.ns, vn.tag) : document.createElement(vn.tag);
    for (var k in vn.attrs) el.setAttribute(k, vn.attrs[k]);
    el.__rvAttrs = vn.attrs;
    setEvents(el, vn.on);
    for (var i = 0; i < vn.kids.length; i++) el.appendChild(create(vn.kids[i]));
    if (typeof vn.ref === 'function') { el.__rvRef = vn.ref; queueRef(vn.ref, el); }
    return el;
  }
  var pendingRefs = [];
  function queueRef(fn, el) { pendingRefs.push([fn, el]); }
  function flushRefs() { var r = pendingRefs; pendingRefs = []; r.forEach(function (p) { try { p[0](p[1]); } catch (e) { console.error(e); } }); }

  function setEvents(el, on) {
    if (!el.__rvOn) el.__rvOn = {};
    var cur = el.__rvOn;
    Object.keys(on).forEach(function (type) {
      if (!(type in cur)) el.addEventListener(type, function (e) { var f = el.__rvOn[type]; if (f) f(e); });
      cur[type] = on[type];
    });
    Object.keys(cur).forEach(function (type) { if (!(type in on)) cur[type] = null; });
  }

  function same(dom, vn) {
    if (!dom) return false;
    if (vn.t === 'text') return dom.nodeType === 3;
    if (vn.t === 'comp') return !!(dom.__rvInst && dom.__rvInst.name === vn.name);
    return dom.nodeType === 1 && !dom.__rvInst && dom.localName === vn.tag;
  }

  function patch(dom, vn) {
    if (vn.t === 'text') { if (dom.nodeValue !== vn.v) dom.nodeValue = vn.v; return; }
    if (vn.t === 'comp') { dom.__rvInst.setProps(vn.props); return; }
    var old = dom.__rvAttrs || attrsOf(dom);
    for (var k in vn.attrs) if (old[k] !== vn.attrs[k]) dom.setAttribute(k, vn.attrs[k]);
    for (var o in old) if (!(o in vn.attrs)) dom.removeAttribute(o);
    dom.__rvAttrs = vn.attrs;
    setEvents(dom, vn.on);
    if (typeof vn.ref === 'function') {
      if (dom.__rvRef !== vn.ref) { dom.__rvRef = vn.ref; queueRef(vn.ref, dom); }
    }
    patchKids(dom, vn.kids);
  }
  function attrsOf(dom) { var o = {}; for (var i = 0; i < dom.attributes.length; i++) o[dom.attributes[i].name] = dom.attributes[i].value; return o; }

  function patchKids(parent, kids) {
    var nodes = Array.prototype.slice.call(parent.childNodes);
    for (var i = 0; i < kids.length; i++) {
      var dom = nodes[i];
      if (same(dom, kids[i])) patch(dom, kids[i]);
      else {
        var fresh = create(kids[i]);
        if (dom) { parent.insertBefore(fresh, dom); nodes.splice(i, 0, fresh); }
        else { parent.appendChild(fresh); nodes.push(fresh); }
        afterInsert(fresh);
      }
    }
    for (var j = nodes.length - 1; j >= kids.length; j--) { unmountTree(nodes[j]); parent.removeChild(nodes[j]); }
  }

  function afterInsert(el) {
    if (el.nodeType !== 1) return;
    var list = [];
    if (el.__rvInst) list.push(el.__rvInst);
    var all = el.querySelectorAll ? el.querySelectorAll('*') : [];
    for (var i = 0; i < all.length; i++) if (all[i].__rvInst) list.push(all[i].__rvInst);
    list.reverse().forEach(function (inst) { inst.didMount(); });
  }
  function unmountTree(el) {
    if (el.nodeType !== 1) return;
    var all = el.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) if (all[i].__rvInst) all[i].__rvInst.willUnmount();
    if (el.__rvInst) el.__rvInst.willUnmount();
    var refs = [el].concat(Array.prototype.slice.call(all));
    refs.forEach(function (n) { if (typeof n.__rvRef === 'function') { try { n.__rvRef(null); } catch (e) {} } });
  }

  /* ---------- component instances ---------- */
  function Instance(name, props) {
    this.name = name;
    injectHead(name);
    var C = getClass(name);
    this.def = DEFS[name];
    this.logic = new C(props || {});
    this.logic.props = props || {};
    this.logic.__inst = this;
    this.queued = false; this.cbs = []; this.mounted = false;
  }
  Instance.prototype.vtree = function () {
    var vals = typeof this.logic.renderVals === 'function' ? this.logic.renderVals() : {};
    var out = build(this.def.tplNodes, [vals], []);
    var root = null;
    for (var i = 0; i < out.length; i++) if (out[i].t !== 'text') { root = out[i]; break; }
    return root;
  };
  Instance.prototype.mountEl = function () {
    var vn = this.vtree();
    this.el = create(vn);
    this.el.__rvInst = this;
    return this.el;
  };
  Instance.prototype.didMount = function () {
    if (this.mounted) return;
    this.mounted = true;
    flushRefs();
    if (typeof this.logic.componentDidMount === 'function') this.logic.componentDidMount();
  };
  Instance.prototype.willUnmount = function () {
    if (!this.mounted) return;
    this.mounted = false;
    if (typeof this.logic.componentWillUnmount === 'function') this.logic.componentWillUnmount();
  };
  Instance.prototype.update = function () {
    var vn = this.vtree();
    if (vn.t === 'comp') return;
    var inst = this.el.__rvInst; this.el.__rvInst = null;
    patch(this.el, vn);
    this.el.__rvInst = inst;
    flushRefs();
  };
  Instance.prototype.setProps = function (props) { this.logic.props = props || {}; this.update(); };
  Instance.prototype.schedule = function (cb) {
    if (cb) this.cbs.push(cb);
    if (this.queued) return;
    this.queued = true;
    var self = this;
    Promise.resolve().then(function () {
      self.queued = false;
      self.update();
      var cbs = self.cbs; self.cbs = [];
      cbs.forEach(function (f) { f(); });
    });
  };

  function mount(name, target) {
    var inst = new Instance(name, {});
    var el = inst.mountEl();
    target.appendChild(el);
    afterInsert(el);
  }

  /* ---------- form delivery ----------
     Enquiry forms (Contact and Home) are emailed through Web3Forms (web3forms.com). The key is
     public by design; the inbox it delivers to is set in the Web3Forms dashboard.
     Media kit requests go to send.php on this server instead. */
  var ENQUIRY_KEY = '3a40044c-aaf1-40d3-b151-b1b023c8a891';
  function sendEnquiry(subject, fields, form) {
    var body = { access_key: ENQUIRY_KEY, subject: subject, from_name: 'RideView website' };
    if (fields.email) body.replyto = String(fields.email).trim();
    var trap = form && form.elements._honey;
    if (trap && trap.value) body.botcheck = true; // Web3Forms drops these as spam
    return post('https://api.web3forms.com/submit', body, fields, null, 20000);
  }
  function send(fields, form) {
    return post('send.php', {}, fields, form, 20000);
  }
  function post(url, body, fields, form, wait) {
    Object.keys(fields).forEach(function (k) { var v = String(fields[k] || '').trim(); if (v) body[k] = v; });
    var trap = form && form.elements._honey;
    if (trap && trap.value) body._honey = trap.value;
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, wait);
    return fetch(url, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal
    }).then(function (res) {
      return res.json().then(function (d) {
        if (!res.ok || String(d.success) !== 'true') throw new Error(d.message || 'Status ' + res.status);
      });
    }).then(function () { clearTimeout(timer); }, function (e) {
      clearTimeout(timer);
      console.error('Form not sent:', e.message);
      throw e;
    });
  }

  window.RV = { define: define, mount: mount, DCLogic: DCLogic, send: send, sendEnquiry: sendEnquiry };
})();
