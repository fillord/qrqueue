import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import i18n from '../src/app/i18n'
import BookingPage from '../src/pages/booking/BookingPage'
import BookingPass from '../src/pages/booking/BookingPass'
import AdminBookings from '../src/pages/booking/AdminBookings'
import BookingSettings from '../src/pages/booking/BookingSettings'

const q = { id: 'q', name: 'Консультация', horizon: 7, minutes: 15 }
const org = { organization_name: 'Atlas', timezone: 'Asia/Almaty', today: '2027-02-02', queues: [q] }
const booking = { ...org, id: 'b', visitor_name: 'Алия', booking_code: 'B-4829', queue_name:q.name,
  slot_start:'2027-02-02T05:00:00Z', slot_end:'2027-02-02T05:15:00Z', status:'confirmed', can_check_in:true }
const mock = (...data: unknown[]) => {
  const fn = vi.fn()
  for (const row of data) fn.mockResolvedValueOnce(Response.json(row))
  vi.stubGlobal('fetch', fn)
  return fn
}
beforeEach(async () => { await i18n.changeLanguage('ru') })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('reserves the local slot and navigates from the management link to the issued ticket', async () => {
  const fetch = mock(org, [booking], { management_url:'/book/b/b#token=secret' }, booking, { ticket_id:'abc' })
  render(<MemoryRouter initialEntries={['/book/atlas']}><Routes>
    <Route path="/book/:orgSlug" element={<BookingPage/>}/>
    <Route path="/book/b/:bookingId" element={<BookingPass/>}/>
    <Route path="/t/abc" element={<div>Boarding Pass</div>}/>
  </Routes></MemoryRouter>)
  fireEvent.click(await screen.findByText(q.name))
  fireEvent.click(await screen.findByText('10:00'))
  fireEvent.change(screen.getByLabelText('Имя'), { target:{value:'Алия'} })
  expect((screen.getByText('Подтвердить запись') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByText('Подтвердить запись'))
  await screen.findByText(booking.booking_code)
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({consent_accepted:true,queue_id:'q', slot_start:booking.slot_start})
  fireEvent.click(screen.getByText(/Я на месте/))
  await screen.findByText('Boarding Pass')
  expect(fetch.mock.calls[4][1].headers['X-Booking-Token']).toBe('secret')
})

it('keeps check-in disabled before the window and requires cancellation confirmation', async () => {
  const fetch = mock({...booking, can_check_in:false}, {...booking,status:'cancelled'})
  render(<MemoryRouter><BookingPass/></MemoryRouter>)
  expect((await screen.findByText(/Я на месте/) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByText('Отменить запись'))
  expect(fetch).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('Отменить запись'))
  await screen.findByText('Запись отменена')
})

it('shows staff appointments, then refreshes after manual check-in', async () => {
  const list = { queues:[q], slug:'atlas', items:[booking], date:org.today }
  const fetch = mock(list, {}, {...list,items:[{...booking,status:'checked_in'}]})
  render(<MemoryRouter><AdminBookings/></MemoryRouter>)
  await screen.findByText('Алия')
  fireEvent.click(screen.getByText('Зарегистрировать в очередь'))
  await screen.findByText('Талон выдан')
  expect(fetch.mock.calls[1][0]).toBe('/api/admin/bookings/b/check-in')
})

it('configures slot capacity for one queue', async () => {
  const fetch = mock([{...q,booking_enabled:false,booking_slot_minutes:15,booking_horizon_days:7,booking_max_per_slot:1}], {})
  render(<BookingSettings/>)
  fireEvent.click(screen.getByText('Онлайн-запись'))
  fireEvent.click(await screen.findByLabelText('Принимать записи'))
  fireEvent.change(screen.getByLabelText('Мест в слоте'), {target:{value:'3'}})
  fireEvent.click(screen.getByText('Сохранить'))
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({booking_enabled:true,booking_max_per_slot:3})
})

it('locks the staff screen on a disabled plan', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({}, {status:403})))
  render(<MemoryRouter><AdminBookings/></MemoryRouter>)
  await screen.findByText(/Модуль недоступен/)
  expect(screen.queryByText(/Скопировать/)).toBeNull()
})

it('prevents a form submission without explicit consent',async()=>{
  const fetch = mock(org,[booking])
  render(<MemoryRouter initialEntries={['/book/atlas']}><Routes>
    <Route path="/book/:orgSlug" element={<BookingPage/>}/>
  </Routes></MemoryRouter>)
  fireEvent.click(await screen.findByText(q.name))
  fireEvent.click(await screen.findByText('10:00'))
  const consent=screen.getByRole('checkbox') as HTMLInputElement
  expect(consent.checked).toBe(false)
  expect(screen.getByRole('link',{name:'Политика конфиденциальности'}).getAttribute('target')).toBe('_blank')
  fireEvent.submit(consent.form!)
  expect(fetch).toHaveBeenCalledTimes(2)
})
