import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../shared/api'

const post = vi.hoisted(() => vi.fn())
vi.mock('../../shared/api', async (orig) => ({ ...(await orig<typeof import('../../shared/api')>()), apiPost: post }))

import { acceptOffer, startSigning } from './cateringApi'

const old = () => new ApiError(400, 'unsupported fields: offerVersion', { error: 'unsupported fields: offerVersion' })

describe('offerVersion against an older API', () => {
  beforeEach(() => post.mockReset())

  it('sign: retries once without offerVersion on 400 unsupported fields', async () => {
    post.mockRejectedValueOnce(old()).mockResolvedValueOnce({ status: 'pending' })
    await expect(startSigning('l', 'r', 't', 2)).resolves.toEqual({ status: 'pending' })
    expect(post).toHaveBeenCalledTimes(2)
    expect(post.mock.calls[0][1]).toEqual({ offerVersion: 2 })
    expect(post.mock.calls[1][1]).toBeUndefined()
  })

  it('accept: retries once without offerVersion and keeps the other fields', async () => {
    post.mockRejectedValueOnce(old()).mockResolvedValueOnce({ status: 'signed' })
    await acceptOffer('l', 'r', 't', { name: 'Anna', acceptTerms: true, offerVersion: 2 })
    expect(post).toHaveBeenCalledTimes(2)
    expect(post.mock.calls[1][1]).toEqual({ name: 'Anna', acceptTerms: true })
  })

  it('does not retry other errors', async () => {
    post.mockRejectedValueOnce(new ApiError(409, 'offer_changed'))
    await expect(startSigning('l', 'r', 't', 2)).rejects.toBeInstanceOf(ApiError)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('retries only once when the older API keeps rejecting', async () => {
    post.mockRejectedValueOnce(old()).mockRejectedValueOnce(old())
    await expect(startSigning('l', 'r', 't', 2)).rejects.toMatchObject({ status: 400 })
    expect(post).toHaveBeenCalledTimes(2)
  })
})
