import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import i18n from '../src/app/i18n'
import QrPosterPage from '../src/pages/admin/QrPosterPage'
import { studioClips, StudioVoice } from '../src/lib/studioVoice'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('uses Kazakh then Russian word order and preserves leading zeros', () => {
  expect(studioClips({ display_number: 'A-042', cabinet_label: 'Кабинет 104' }, 'both')).toEqual([
    'chime', 'kk/ticket', 'kk/A', 'kk/0', 'kk/40', 'kk/2', 'kk/100', 'kk/4', 'kk/room',
    'ru/ticket', 'ru/A', 'ru/0', 'ru/40', 'ru/2', 'ru/room', 'ru/100', 'ru/4',
  ])
  expect(studioClips({ display_number: 'D-001', cabinet_label: '205' }, 'ru')).toEqual([
    'chime', 'ru/ticket', 'ru/D', 'ru/0', 'ru/0', 'ru/1', 'ru/room', 'ru/200', 'ru/5',
  ])
  expect(studioClips({ display_number: '600-001', cabinet_label: 'Окно №12' }, 'kk')).toEqual([
    'chime', 'kk/ticket', 'kk/600', 'kk/0', 'kk/0', 'kk/1', 'kk/12', 'kk/window',
  ])
})

it('falls back once per call and waits for completion before starting the next', async () => {
  vi.stubGlobal('speechSynthesis', {})
  vi.stubGlobal('SpeechSynthesisUtterance', class {})
  const studio = new StudioVoice()
  const fallback = vi.fn<(done: () => void) => void>()
  const one = studio.enqueue({ display_number: '☆001', cabinet_label: '205' }, 'kk', fallback)
  const two = studio.enqueue({ display_number: 'A-042', cabinet_label: '104' }, 'ru', fallback)
  await vi.waitFor(() => expect(fallback).toHaveBeenCalledTimes(1))
  fallback.mock.calls[0][0]()
  await one
  await vi.waitFor(() => expect(fallback).toHaveBeenCalledTimes(2))
  fallback.mock.calls[1][0]()
  await two
})

it('prints A4 by default and switches QR, size and language for a single service', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    name: 'Atlas', token: 'poster.all', queues: [{ id: 'one', name: 'Desk', token: 'poster.one' }],
  })))
  render(<MemoryRouter><QrPosterPage/></MemoryRouter>)
  await screen.findByText('Электрондық кезек')
  screen.getByText('Электронная очередь')
  const code = () => document.querySelector('.poster-code path')!.getAttribute('d')
  const first = code()
  expect(document.querySelector('.poster-paper')!.getAttribute('data-size')).toBe('A4')
  fireEvent.click(screen.getByText('A5'))
  fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'one' } })
  fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'en' } })
  expect(document.querySelector('.poster-paper style')!.textContent).toContain('A5 portrait')
  expect(code()).not.toBe(first)
  screen.getByText('Electronic queue')
  expect(screen.queryByText('Электронная очередь')).toBeNull()
})

it('blocks the poster controls when the server disables the module', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ detail: { code: 'plan_feature_unavailable' } }, { status: 403 })))
  render(<MemoryRouter><QrPosterPage/></MemoryRouter>)
  await screen.findByText(i18n.t('poster.locked'))
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(document.querySelector('.poster-code')).toBeNull()
})
