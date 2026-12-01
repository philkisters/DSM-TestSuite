import {
  NetworkCreateSchema,
  NetworkDefinitionApiSchema,
  NetworkValidationApiSchema,
  type NetworkCreateInput,
  type NetworkDefinition,
  type NetworkValidation
} from '~~/shared/network'

export async function createNetwork(
  groupId: number,
  input: NetworkCreateInput
): Promise<NetworkDefinition> {
  const response = await fetch(`/testsuite/groups/${groupId}/networks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(NetworkCreateSchema.parse(input))
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = typeof data?.detail === 'string'
      ? data.detail
      : `Failed to save network (${response.status})`
    throw new Error(detail)
  }
  return NetworkDefinitionApiSchema.parse(data)
}

export async function getNetwork(
  networkId: string
): Promise<NetworkDefinition | null> {
  const response = await fetch(`/testsuite/networks/${encodeURIComponent(networkId)}`)
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = typeof data?.detail === 'string'
      ? data.detail
      : `Failed to load network (${response.status})`
    throw new Error(detail)
  }
  return NetworkDefinitionApiSchema.parse(data)
}

export async function putNetworkImage(
  networkId: string,
  peerId: string,
  imageId: string,
  image: string
): Promise<void> {
  const response = await fetch(
    `/testsuite/networks/${encodeURIComponent(networkId)}/images`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ peer_id: peerId, image_id: imageId, image })
    }
  )
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = typeof data?.detail === 'string'
      ? data.detail
      : `Failed to put image (${response.status})`
    throw new Error(detail)
  }
}

export async function validateNetwork(
  networkId: string
): Promise<NetworkValidation> {
  const response = await fetch(
    `/testsuite/networks/${encodeURIComponent(networkId)}/validate`,
    { method: 'POST' }
  )
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = typeof data?.detail === 'string'
      ? data.detail
      : `Failed to validate network (${response.status})`
    throw new Error(detail)
  }
  return NetworkValidationApiSchema.parse(data)
}
