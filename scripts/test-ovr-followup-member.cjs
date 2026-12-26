const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const asset = fs.readFileSync(path.join(__dirname, '../assets/ovr-member-followup.js'), 'utf8');
const id = {
  user: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  both: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  confirm: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
  other: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
  new: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'
};
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
function fixture(requestId, type, scope = 'personal', target_user_id = id.user) {
  return {
    id: requestId, scope, target_user_id, title: type === 'both' ? '<img src=x>' : type,
    message: 'Required response', status: 'requested', require_document: type === 'both' || type === 'document',
    require_confirmation: type === 'both' || type === 'confirmation'
  };
}
async function main() {
  const nodes = new Map(), sessions = new Map();
  let modal, realtime, uploads = 0, attempts = 0, logoutScope, signedOut;
  const requested = [
    fixture(id.both, 'both'), fixture(id.confirm, 'confirmation'),
    fixture(id.other, 'document', 'driver'), fixture(id.other, 'both', 'personal', id.other)
  ];
  const calls = [];
  const document = {
    body: { children: [], append(node) { this.children.push(node); node.isConnected = true; } },
    activeElement: null, visibilityState: 'visible', createElement() { modal = raw(); return modal; },
    addEventListener() {}, removeEventListener() {}
  };
  function raw() {
    return {
      callbacks: {}, value: '', textContent: '', isConnected: true,
      setAttribute() {}, addEventListener(type, callback) { this.callbacks[type] = callback; },
      focus() { document.activeElement = this; },
      reset() {
        for (const key of ['[data-followup-file]', '[data-followup-camera]']) {
          const item = this.querySelector(key);
          item.files = [];
          item.value = '';
        }
        this.querySelector('[data-followup-confirm]').checked = false;
      },
      querySelector(key) {
        if (!nodes.has(key)) nodes.set(key, raw());
        return nodes.get(key);
      },
      showModal() { this.open = true; },
      close() { this.open = false; },
      remove() { this.isConnected = false; }
    };
  }
  const lookup = key => modal.querySelector(key);
  const former = raw();
  former.focus();
  const window = {
    sessionStorage: { getItem: k => sessions.get(k), setItem: (k, v) => sessions.set(k, v), removeItem: k => sessions.delete(k) },
    setInterval() {}, clearInterval() {}, addEventListener() {}, removeEventListener() {}
  };
  const client = {
    from(table) {
      assert.equal(table, 'ovr_followup_requests');
      const where = [];
      return {
        select() { return this; }, eq(k, v) { where.push([k, v]); return this; }, order() { return this; },
        async limit() {
          assert.deepEqual(where, [['scope', 'personal'], ['target_user_id', id.user], ['status', 'requested']]);
          // Deliberately return extra rows to verify that the UI also filters them.
          return { data: requested };
        }
      };
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, 'ovr-followup-documents');
        return { async upload(filePath, _file, options) {
          uploads++;
          assert.match(filePath, new RegExp('^' + id.user + '/' + id.both + '/[a-f0-9-]+[.]pdf$'));
          assert.equal(options.upsert, false);
          return { data: { path: filePath } };
        } };
      }
    },
    async rpc(name, args) {
      assert.equal(name, 'ovr_followup_submit');
      calls.push(args);
      if (++attempts === 1) return { error: 'transient' };
      const row = requested.find(row => row.id === args.p_request_id && row.target_user_id === id.user);
      row.status = 'submitted';
      return { data: row };
    },
    auth: {
      onAuthStateChange(callback) { signedOut = callback; return { data: { subscription: { unsubscribe() {} } } }; },
      async signOut(options) { logoutScope = options.scope; signedOut('SIGNED_OUT'); return {}; }
    },
    channel() { return { on(_event, config, cb) { assert.equal(config.filter, 'target_user_id=eq.' + id.user); realtime = cb; return this; }, subscribe() { return this; } }; },
    removeChannel() {}
  };
  vm.runInNewContext(asset, { window, document, crypto: { randomUUID }, location: { reload() {} } });
  window.OVRMemberFollowup.start({ client, userId: id.user, scope: 'personal', onLogout() {} });
  await settle();
  assert.ok(modal.open);
  assert.equal(document.activeElement, lookup('#ovr-followup-title'));
  assert.equal(lookup('#ovr-followup-title').textContent, '<img src=x>');
  let blocked = false;
  modal.callbacks.cancel({ preventDefault() { blocked = true; } });
  assert.ok(blocked);
  const submit = () => lookup('[data-followup-form]').callbacks.submit({ preventDefault() {} });
  await submit();
  assert.equal(attempts, 0, 'document required');
  const picked = lookup('[data-followup-file]');
  picked.files = [{ name: 'document.pdf', size: 200, type: 'application/pdf' }];
  picked.callbacks.change();
  await submit();
  assert.equal(attempts, 0, 'confirmation required');
  lookup('[data-followup-confirm]').checked = true;
  await submit();
  assert.equal(uploads, 1);
  assert.equal(attempts, 1);
  assert.ok(modal.open && picked.disabled, 'retain staged upload and modal after failed RPC');
  await settle();
  await submit();
  assert.equal(attempts, 2);
  assert.equal(uploads, 1, 'no upload repeated');
  assert.equal(calls[0].p_storage_path, calls[1].p_storage_path);
  assert.equal(lookup('#ovr-followup-title').textContent, 'confirmation');
  assert.ok(lookup('[data-followup-uploads]').hidden, 'only confirmation for second request');
  lookup('[data-followup-confirm]').checked = true;
  await submit();
  assert.equal(calls[2].p_storage_path, null);
  assert.equal(modal.open, false, 'closed only after final save');
  assert.equal(document.activeElement, former);
  await settle();
  requested.push(fixture(id.new, 'confirmation'));
  realtime();
  await settle();
  assert.ok(modal.open, 'realtime request appears in existing session');
  await lookup('[data-followup-logout]').callbacks.click();
  assert.equal(logoutScope, 'local');
  assert.equal(modal.isConnected, false);
  console.log('PASS: member follow-up owner/portal scope, modal focus and escape, required fields, retries, realtime, and local logout.');
}
main().catch(error => { console.error(error); process.exit(1); });
