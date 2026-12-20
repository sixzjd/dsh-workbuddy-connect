// Isolated rotating-token simulation. No live credentials or network.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkBuddyCredentialStore } from '../lib/auth.js'
import { WORKBUDDY_VARIANTS } from '../lib/variants.js'
const realNow = Date.now
const dataDir = mkdtempSync(join(tmpdir(), 'wb-renew-'))
let time = realNow()
const day = 86400000
Date.now = () => time
try {
  for (const variant of WORKBUDDY_VARIANTS) {
    const valid = new Map()
    const lifetime = variant.region === 'cn' ? 28 : 365
    let issued = 0
    function issue(uid) {
      const iat = Math.floor(time / 1000)
      const claims = { iat, exp: iat + lifetime * 86400, uid }
      const refreshToken = 'test-' + ++issued
      valid.set(uid, { token: refreshToken, end: time + 30 * day })
      return { accessToken: 'test.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.test',
        refreshToken, expiresInSec: lifetime * 86400, refreshExpiresInSec: 30 * 86400 }
    }
    const make = () => new WorkBuddyCredentialStore({ variant, dataDir, refresh: async c => {
      const expected = valid.get(c.uid)
      assert.equal(c.refreshToken, expected.token)
      assert.ok(time < expected.end)
      return issue(c.uid)
    } })
    for (const uid of ['first', 'second']) {
      await make().save({ ...issue(uid), uid, region: variant.region, domain: new URL(variant.signInUrl).hostname,
        expiresAtMs: time + lifetime * day, source: 'login' })
    }
    for (let i = 1; i <= 60; i++) {
      time += day
      const store = make()
      if (i % 15 === 0) await store.accounts.activate(i % 30 ? 'first' : 'second')
      const selected = await store.accounts.activeHash()
      await Promise.all([store.resolve(), store.renewSavedAccounts()])
      assert.equal(await make().accounts.activeHash(), selected)
      for (const uid of valid.keys()) {
        const c = await make().accounts.credential(uid)
        assert.equal(c.refreshToken, valid.get(uid).token)
        assert.ok(c.expiresAtMs > time && valid.get(uid).end > time)
      }
    }
    assert.equal(issued, 122)
    console.log(variant.region, '60 simulated days, 120 renewals and 4 switches passed')
  }
} finally {
  Date.now = realNow
  rmSync(dataDir, { recursive: true, force: true })
}
