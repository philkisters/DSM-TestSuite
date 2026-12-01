import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { registerHooks, stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import { compileScript, parse } from '@vue/compiler-sfc'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('~~/')) {
      return nextResolve(new URL(`../${specifier.slice(3)}.ts`, import.meta.url).href, context)
    }
    if (specifier.startsWith('~/')) {
      return nextResolve(new URL(`../app/${specifier.slice(2)}.ts`, import.meta.url).href, context)
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.endsWith('/Network/ImageModal.vue') || url.endsWith('/Network/PeerDetails.vue') || url.endsWith('/Util/HashHint.vue') || url.endsWith('/Util/HashChecker.vue')) {
      const source = readFileSync(new URL(url), 'utf8')
      const script = compileScript(parse(source).descriptor, { id: url }).content
      return {
        format: 'module',
        source: stripTypeScriptTypes(`import { ref, shallowRef, computed, watch, onScopeDispose } from 'vue'\n${script}`, { mode: 'transform' }),
        shortCircuit: true
      }
    }
    if (url.endsWith('/shared/protocol.ts')) {
      return {
        format: 'module',
        source: stripTypeScriptTypes(readFileSync(new URL(url), 'utf8'), { mode: 'transform' }),
        shortCircuit: true
      }
    }
    return nextLoad(url, context)
  }
})

const { getPeerFingers, getPeerImages, getPeerImage } = await import('../app/services/backend/proxy.service.ts')
const { putNetworkImage, validateNetwork } = await import('../app/services/backend/network.service.ts')
const { usePeerImages } = await import('../app/composables/usePeerImages.ts')
const { readPngAsBase64 } = await import('../app/utils/png.ts')
const { default: ImageModal } = await import('../app/components/Network/ImageModal.vue')
const { default: PeerDetails } = await import('../app/components/Network/PeerDetails.vue')
const { default: HashHint } = await import('../app/components/Util/HashHint.vue')
const { default: HashChecker } = await import('../app/components/Util/HashChecker.vue')
const { effectScope, reactive, ref } = await import('vue')
const envelope = {
  sender: { network_id: 'network', peer_id: 'peer-a' },
  receiver: { network_id: 'network', peer_id: 'Webtool' }
}

test('requests and deduplicates fingers for the selected peer', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...envelope,
    code: 6,
    content: {
      fingers: [
        { network_id: 'network', peer_id: 'peer-b' },
        { network_id: 'network', peer_id: 'peer-b' },
        { network_id: 'network', peer_id: 'peer-a' }
      ]
    }
  }))
  const controller = new AbortController()
  assert.deepEqual(await getPeerFingers('network', 'peer-a', controller.signal), ['peer-b', 'peer-a'])
  const [url, options] = fetchMock.mock.calls[0].arguments
  assert.equal(url, '/proxy/message')
  assert.equal(options.method, 'POST')
  assert.equal(options.signal, controller.signal)
  assert.deepEqual(JSON.parse(options.body), {
    sender: { network_id: 'network', peer_id: 'Webtool' },
    receiver: { network_id: 'network', peer_id: 'peer-a' },
    code: 5,
    content: {}
  })
})

test('reports HTTP, peer, and malformed response errors', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 400 }))
  await assert.rejects(getPeerFingers('network', 'peer-a'), /400/)

  fetchMock.mock.mockImplementation(async () => Response.json({ ...envelope, code: -1, content: { message: 'not joined' } }))
  await assert.rejects(getPeerFingers('network', 'peer-a'), /not joined/)

  fetchMock.mock.mockImplementation(async () => Response.json({ ...envelope, code: 6, content: {} }))
  await assert.rejects(getPeerFingers('network', 'peer-a'), /fingers/)

  fetchMock.mock.mockImplementation(async () => Response.json({
    ...envelope,
    code: 6,
    content: { fingers: [{ network_id: 'other', peer_id: 'peer' }] }
  }))
  await assert.rejects(getPeerFingers('network', 'peer-a'), /different network/)

  fetchMock.mock.mockImplementation(async () => Response.json({
    ...envelope,
    sender: { network_id: 'network', peer_id: 'other' },
    code: 6,
    content: { fingers: [] }
  }))
  await assert.rejects(getPeerFingers('network', 'peer-a'), /incorrect sender or receiver/)
})

test('requests the selected peer’s image IDs, including an empty list', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...envelope,
    code: 9,
    content: { images: ['image-1', 'image-2'] }
  }))
  assert.deepEqual(await getPeerImages('network', 'peer-a'), ['image-1', 'image-2'])
  const [url, options] = fetchMock.mock.calls[0].arguments
  assert.equal(url, '/proxy/message')
  assert.deepEqual(JSON.parse(options.body), {
    sender: { network_id: 'network', peer_id: 'Webtool' },
    receiver: { network_id: 'network', peer_id: 'peer-a' },
    code: 8,
    content: {}
  })

  fetchMock.mock.mockImplementation(async () => Response.json({ ...envelope, code: 9, content: { images: [] } }))
  assert.deepEqual(await getPeerImages('network', 'peer-a'), [])
})

test('rejects invalid image responses and propagates peer errors', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...envelope, code: 9, content: { images: ['image-1', 42] }
  }))
  await assert.rejects(getPeerImages('network', 'peer-a'), /images/)

  fetchMock.mock.mockImplementation(async () => Response.json({
    ...envelope, code: 6, content: { images: [] }
  }))
  await assert.rejects(getPeerImages('network', 'peer-a'), /code/)

  fetchMock.mock.mockImplementation(async () => Response.json({
    ...envelope, code: -1, content: { message: 'not joined' }
  }))
  await assert.rejects(getPeerImages('network', 'peer-a'), /not joined/)
})

test('requests an image and validates the response identity and ID', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...envelope, code: 7, content: { image_id: 'image-1', image: 'aW1hZ2U=' }
  }))
  const controller = new AbortController()
  assert.equal(await getPeerImage('network', 'peer-a', 'image-1', controller.signal), 'aW1hZ2U=')
  const [, options] = fetchMock.mock.calls[0].arguments
  assert.equal(options.signal, controller.signal)
  assert.deepEqual(JSON.parse(options.body), {
    sender: envelope.receiver, receiver: envelope.sender, code: 10, content: { image_id: 'image-1' }
  })

  fetchMock.mock.mockImplementation(async () => Response.json({
    ...envelope, code: 7, content: { image_id: 'other', image: 'aW1hZ2U=' }
  }))
  await assert.rejects(getPeerImage('network', 'peer-a', 'image-1'), /incorrect image ID/)
  fetchMock.mock.mockImplementation(async () => Response.json({
    ...envelope, code: -1, content: { message: 'not found' }
  }))
  await assert.rejects(getPeerImage('network', 'peer-a', 'image-1'), /not found/)
})

test('loads previews on demand, retries failures and discards stale peer responses', async (t) => {
  const pending = []
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise(resolve => pending.push({ resolve, options })))
  const props = reactive({
    networkId: 'network', peerId: 'peer-a', peer: null, images: ['one', 'two'], busy: null
  })
  const scope = effectScope()
  const details = scope.run(() => PeerDetails.setup(props, { expose() {}, emit() {} }))
  assert.equal(pending.length, 0)
  const first = details.loadImages()
  assert.equal(pending.length, 2)
  assert.equal(details.loading.value, true)
  const respond = (index, peer, code, content) => pending[index].resolve(Response.json({
    sender: { network_id: 'network', peer_id: peer }, receiver: envelope.receiver, code, content
  }))
  respond(0, 'peer-a', 7, { image_id: 'one', image: 'b25l' })
  respond(1, 'peer-a', -1, { message: 'not found' })
  await first
  assert.equal(details.loadedImages.value.get('one'), 'b25l')
  assert.match(details.imageErrors.value.get('two'), /not found/)
  const retry = details.loadImages()
  assert.equal(pending.length, 3)
  assert.equal(JSON.parse(pending[2].options.body).content.image_id, 'two')
  props.peerId = 'peer-b'
  assert.equal(pending[2].options.signal.aborted, true)
  respond(2, 'peer-a', 7, { image_id: 'two', image: 'dHdv' })
  await retry
  assert.equal(details.loadedImages.value.size, 0)
  assert.equal(details.imageErrors.value.size, 0)
  assert.equal(details.loading.value, false)
  scope.stop()
})

test('keeps per-peer image lists across selections and ignores stale responses', async (t) => {
  const pending = []
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise((resolve) => {
    pending.push({ resolve, options })
  }))
  const network = ref('network')
  const selected = ref(null)
  const scope = effectScope()
  const images = scope.run(() => usePeerImages(network, selected))
  const respond = async (index, peer, images) => {
    pending[index].resolve(Response.json({
      sender: { network_id: 'network', peer_id: peer },
      receiver: envelope.receiver,
      code: 9,
      content: { images }
    }))
    await new Promise(resolve => setImmediate(resolve))
  }

  assert.equal(images.value.get('peer-a'), undefined)
  selected.value = 'peer-a'
  selected.value = 'peer-b'
  await respond(1, 'peer-b', [])
  await respond(0, 'peer-a', ['one'])
  assert.deepEqual(images.value.get('peer-a'), ['one'])
  assert.deepEqual(images.value.get('peer-b'), [])

  selected.value = 'peer-a'
  selected.value = null
  selected.value = 'peer-a'
  assert.equal(pending[2].options.signal.aborted, true)
  await respond(3, 'peer-a', ['one', 'two'])
  await respond(2, 'peer-a', [])
  assert.deepEqual(images.value.get('peer-a'), ['one', 'two'])

  selected.value = 'peer-b'
  network.value = 'another-network'
  assert.equal(pending[4].options.signal.aborted, true)
  assert.equal(images.value.size, 0)
  scope.stop()
  assert.equal(pending[5].options.signal.aborted, true)
})

test('uploads images through the TestSuite network API', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json(
    { accepted: true },
    { status: 202 }
  ))
  await putNetworkImage('network', 'peer-a', 'image-0.png', 'iVBORw0KGgo=')
  const [url, options] = fetchMock.mock.calls[0].arguments
  assert.equal(url, '/testsuite/networks/network/images')
  assert.equal(options.method, 'POST')
  assert.deepEqual(JSON.parse(options.body), {
    peer_id: 'peer-a',
    image_id: 'image-0.png',
    image: 'iVBORw0KGgo='
  })

  fetchMock.mock.mockImplementation(async () => Response.json(
    { detail: 'image rejected' },
    { status: 502 }
  ))
  await assert.rejects(
    putNetworkImage('network', 'peer-a', 'image-0.png', 'abc'),
    /image rejected/
  )
})

test('manually validates the network through the TestSuite API', async (t) => {
  const result = {
    valid: false,
    errors: ['finger table of peer-a is wrong', 'image list of peer-a is wrong'],
    message: 'network is not valid (1 peer(s) wrong)'
  }
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json(result))
  assert.deepEqual(await validateNetwork('network one'), result)
  const [url, options] = fetchMock.mock.calls[0].arguments
  assert.equal(url, '/testsuite/networks/network%20one/validate')
  assert.equal(options.method, 'POST')
})

test('encodes PNG files without the data URL prefix and rejects invalid files', async (t) => {
  const previousReader = globalThis.FileReader
  t.after(() => {
    if (previousReader === undefined) delete globalThis.FileReader
    else globalThis.FileReader = previousReader
  })
  globalThis.FileReader = class {
    async readAsDataURL(file) {
      this.result = `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`
      this.onload()
    }
  }
  const png = new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], 'test.PNG', { type: 'image/png' })
  assert.equal(await readPngAsBase64(png), 'iVBORw0KGgo=')
  await assert.rejects(readPngAsBase64(new File(['not png'], 'test.png')), /valid PNG/)
  await assert.rejects(readPngAsBase64(new File([await png.arrayBuffer()], 'test.jpg')), /valid PNG/)
})

test('defaults the image ID to the filename without overwriting a custom ID', async (t) => {
  const previousReader = globalThis.FileReader
  t.after(() => {
    if (previousReader === undefined) delete globalThis.FileReader
    else globalThis.FileReader = previousReader
  })
  globalThis.FileReader = class {
    async readAsDataURL(file) {
      this.result = `data:image/png;base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`
      this.onload()
    }
  }
  const scope = effectScope()
  const modal = scope.run(() => ImageModal.setup({
    networkId: 'network', peers: [{ peerId: 'peer-a' }], selectedPeer: 'peer-a'
  }, { expose() {} }))
  const png = name => new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], name)
  modal.openModal()
  modal.file.value = png('first.png')
  assert.equal(modal.imageId.value, 'first.png')
  modal.file.value = png('second.png')
  assert.equal(modal.imageId.value, 'second.png')
  modal.imageId.value = 'custom-id'
  modal.file.value = png('third.png')
  assert.equal(modal.imageId.value, 'custom-id')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(modal.preview.value, 'data:image/png;base64,iVBORw0KGgo=')
  assert.equal(modal.canSubmit.value, false)
  scope.stop()
})

test('shows the chained hash and responsible peer for every replica', () => {
  const scope = effectScope()
  const modal = scope.run(() => ImageModal.setup({
    networkId: 'network',
    peers: [
      { peerId: 'peer-a' },
      { peerId: 'peer-b' },
      { peerId: 'peer-c' }
    ],
    selectedPeer: 'peer-a',
    replicationFactor: 3
  }, { expose() {} }))

  const first = createHash('sha256').update('image-0.png').digest()
  const second = createHash('sha256').update(first).digest()
  const third = createHash('sha256').update(second).digest()
  const hashes = [first, second, third].map(digest => digest.toString('hex'))
  const routes = modal.routesFor('image-0.png')
  assert.deepEqual(routes.map(route => route.hash), hashes.map(hash => hash.slice(0, 8)))
  for (const route of routes) {
    assert.ok(['peer-a', 'peer-b', 'peer-c'].includes(route.peerId))
  }
  scope.stop()
})

test('hash checker updates replica hashes and rejects invalid factors', () => {
  const checker = HashChecker.setup({}, { expose() {} })
  checker.id.value = 'image-0.png'
  const first = createHash('sha256').update('image-0.png').digest()
  const second = createHash('sha256').update(first).digest()
  const third = createHash('sha256').update(second).digest()
  assert.deepEqual(checker.hashes.value, [first.toString('hex')])

  checker.replicationFactor.value = 3
  assert.deepEqual(checker.hashes.value, [first, second, third].map(digest => digest.toString('hex')))
  checker.id.value = 'another-id'
  assert.equal(checker.hashes.value[0], createHash('sha256').update('another-id').digest('hex'))

  for (const invalid of ['', 0, -1, 1.5]) {
    checker.replicationFactor.value = invalid
    assert.equal(checker.replicationValid.value, false)
    assert.deepEqual(checker.hashes.value, [])
  }
  checker.replicationFactor.value = 1
  assert.equal(checker.hashes.value.length, 1)
})

test('multi upload assigns peers, sends sequentially and resumes after a failure', async (t) => {
  t.mock.method(Math, 'random', (() => {
    const values = [0, 0.99]
    return () => values.shift() ?? 0
  })())
  const previousReader = globalThis.FileReader
  const previousImage = globalThis.Image
  const previousToast = globalThis.useToast
  t.after(() => {
    if (previousReader === undefined) delete globalThis.FileReader
    else globalThis.FileReader = previousReader
    if (previousImage === undefined) delete globalThis.Image
    else globalThis.Image = previousImage
    if (previousToast === undefined) delete globalThis.useToast
    else globalThis.useToast = previousToast
  })
  globalThis.FileReader = class {
    async readAsDataURL(file) {
      this.result = `data:image/png;base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`
      this.onload()
    }
  }
  globalThis.Image = class {
    set src(_value) { queueMicrotask(() => this.onload()) }
  }
  globalThis.useToast = () => ({ add() {} })
  const pending = []
  t.mock.method(globalThis, 'fetch', (_url, options) => new Promise(resolve => pending.push({ resolve, options })))
  const props = reactive({
    networkId: 'network', peers: [{ peerId: 'peer-a' }, { peerId: 'peer-b' }], selectedPeer: null
  })
  const scope = effectScope()
  const modal = scope.run(() => ImageModal.setup(props, { expose() {} }))
  const png = name => new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], name)
  modal.files.value = [png('first.png'), png('second.png')]
  await new Promise(resolve => setImmediate(resolve))
  const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 8)
  assert.deepEqual(modal.uploads.value.map(({ imageId, hash, peerId, peerHash }) => ({ imageId, hash, peerId, peerHash })), [
    { imageId: 'first.png', hash: hash('first.png'), peerId: 'peer-a', peerHash: hash('peer-a') },
    { imageId: 'second.png', hash: hash('second.png'), peerId: 'peer-b', peerHash: hash('peer-b') }
  ])
  assert.equal(modal.canSubmitMultiple.value, true)
  const respond = (index, status, detail) => pending[index].resolve(Response.json(
    detail ? { detail } : { accepted: true },
    { status }
  ))
  const firstAttempt = modal.submitMultiple()
  assert.equal(pending.length, 1)
  assert.equal(JSON.parse(pending[0].options.body).image_id, 'first.png')
  respond(0, 202)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(modal.sentCount.value, 1)
  assert.equal(pending.length, 2)
  assert.equal(JSON.parse(pending[1].options.body).peer_id, 'peer-b')
  respond(1, 502, 'rejected')
  await firstAttempt
  assert.match(modal.uploadError.value, /second.png.*rejected/)
  assert.equal(modal.sentCount.value, 1)
  const originalFiles = [...modal.files.value]
  modal.files.value = [...originalFiles, png('third.png')]
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(modal.sentCount.value, 1)
  assert.equal(modal.uploads.value[1].peerId, 'peer-b')
  modal.files.value = originalFiles
  assert.equal(modal.sentCount.value, 1)
  assert.equal(modal.uploads.value[1].peerId, 'peer-b')
  const retry = modal.submitMultiple()
  assert.equal(JSON.parse(pending[2].options.body).image_id, 'second.png')
  respond(2, 202)
  await retry
  assert.equal(modal.sentCount.value, 2)
  assert.equal(modal.canSubmitMultiple.value, false)
  modal.files.value = [originalFiles[1]]
  assert.equal(modal.sentCount.value, 1)
  assert.equal(modal.canSubmitMultiple.value, false)
  scope.stop()
})

test('multi upload rejects invalid files and prevents sending to unavailable peers', async (t) => {
  const previousReader = globalThis.FileReader
  const previousImage = globalThis.Image
  t.after(() => {
    if (previousReader === undefined) delete globalThis.FileReader
    else globalThis.FileReader = previousReader
    if (previousImage === undefined) delete globalThis.Image
    else globalThis.Image = previousImage
  })
  globalThis.FileReader = class {
    async readAsDataURL(file) {
      this.result = `data:image/png;base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`
      this.onload()
    }
  }
  globalThis.Image = class {
    set src(_value) { queueMicrotask(() => this.onerror()) }
  }
  const props = reactive({ networkId: 'network', peers: [{ peerId: 'peer-a' }], selectedPeer: null })
  const scope = effectScope()
  const modal = scope.run(() => ImageModal.setup(props, { expose() {} }))
  const png = new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], 'invalid.png')
  modal.files.value = [png, new File(['bad'], 'bad.png')]
  await new Promise(resolve => setImmediate(resolve))
  assert.match(modal.uploads.value[0].error, /preview/)
  assert.match(modal.uploads.value[1].error, /valid PNG/)
  assert.equal(modal.canSubmitMultiple.value, false)
  props.peers = []
  assert.equal(modal.missingPeer.value, true)
  scope.stop()
})

test('shared hash hint hashes the exact ID and updates when it changes', () => {
  const props = reactive({ value: '' })
  const scope = effectScope()
  const hint = scope.run(() => HashHint.setup(props, { expose() {} }))
  assert.equal(hint.hash.value, '-')
  props.value = 'image-0.png'
  assert.equal(hint.hash.value, createHash('sha256').update('image-0.png').digest('hex').slice(0, 8))
  props.value = ' image-0.png '
  assert.equal(hint.hash.value, createHash('sha256').update(' image-0.png ').digest('hex').slice(0, 8))
  scope.stop()
})
