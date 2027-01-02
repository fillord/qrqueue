import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import i18n from '../src/app/i18n'
import LoginPage from '../src/pages/login/LoginPage'
import TrustedDevices from '../src/pages/profile/TrustedDevices'
import { apiGet, apiDelete } from '../src/api/client'

const auth = vi.hoisted(()=>({login:vi.fn(), completeTotp:vi.fn()}))
vi.mock('../src/app/AuthContext',()=>({useAuth:()=>auth}))
vi.mock('../src/api/client',async original=>({...await original(),apiGet:vi.fn(),apiDelete:vi.fn()}))
beforeEach(async()=>{await i18n.changeLanguage('ru')})
afterEach(cleanup)

function start() {
  const {container}=render(<MemoryRouter><LoginPage/></MemoryRouter>)
  const lock=container.querySelector('.vault')!
  expect(lock.getAttribute('data-state')).toBe('locked')
  expect(lock.querySelectorAll('[stroke-dasharray]')).toHaveLength(6)
  fireEvent.change(screen.getByLabelText('Email'),{target:{value:'a@example.com'}})
  fireEvent.change(screen.getByLabelText('Пароль'),{target:{value:'example'}})
  expect(lock.getAttribute('data-state')).toBe('aligning')
  fireEvent.click(screen.getByText('Войти'))
  return lock
}

it('aligns the six rings, advances, backspaces, pastes and unlocks',async()=>{
  auth.login.mockResolvedValueOnce({kind:'totp',reason:'new_ip'})
  auth.completeTotp.mockResolvedValueOnce({role:'operator'})
  const lock=start()
  await screen.findByText(/IP-адрес/)
  const cells=screen.getAllByRole('textbox')
  expect(cells).toHaveLength(6)
  fireEvent.change(cells[0],{target:{value:'1'}})
  expect(document.activeElement).toBe(cells[1])
  fireEvent.keyDown(cells[1],{key:'Backspace'})
  expect(document.activeElement).toBe(cells[0])
  expect(lock.getAttribute('data-state')).toBe('locked')
  fireEvent.paste(cells[0],{clipboardData:{getData:()=>'012 345'}})
  expect(screen.getByRole('status').textContent).toBe('Заблокировано')
  fireEvent.click(screen.getByText('Подтвердить'))
  await screen.findByText('Добро пожаловать')
  expect(auth.completeTotp).toHaveBeenCalledWith('012345')
  expect(lock.getAttribute('data-state')).toBe('unlocked')
})

it('shows a refusal and clears the error on edit',async()=>{
  auth.login.mockRejectedValueOnce(new Error())
  const lock=start()
  await screen.findByRole('alert')
  expect(lock.getAttribute('data-state')).toBe('error')
  fireEvent.change(screen.getByLabelText('Пароль'),{target:{value:'new'}})
  expect(lock.getAttribute('data-state')).toBe('aligning')
})

it('revokes a single device then the rest',async()=>{
  vi.mocked(apiGet).mockResolvedValueOnce([1,2].map(id=>({id:String(id),browser:'Chrome',trusted_ip:'192.0.2.'+id,is_current:id===1,last_used_at:new Date().toISOString()})))
  render(<TrustedDevices/>)
  await screen.findByText('Текущее')
  fireEvent.click(screen.getAllByText('Отозвать')[0])
  await waitFor(()=>expect(screen.queryByText('Текущее')).toBeNull())
  expect(apiDelete).toHaveBeenCalledWith('/api/auth/trusted-devices/1')
  fireEvent.click(screen.getByText('Отозвать все'))
  await screen.findByText('Нет доверенных устройств')
  expect(apiDelete).toHaveBeenCalledWith('/api/auth/trusted-devices')
})

it('clears refused OTP and returns focus to the first cell',async()=>{
  auth.login.mockResolvedValueOnce({kind:'totp',reason:'new_device'})
  auth.completeTotp.mockRejectedValueOnce(new Error())
  const lock=start()
  await screen.findByText(/нового устройства/)
  const first=screen.getAllByRole('textbox')[0]
  fireEvent.change(first,{target:{value:'000111'}})
  fireEvent.click(screen.getByText('Подтвердить'))
  await screen.findByRole('alert')
  expect(lock.getAttribute('data-state')).toBe('error')
  expect(document.activeElement).toBe(first)
  expect((first as HTMLInputElement).value).toBe('')
  fireEvent.click(screen.getByText('Назад ко входу'))
  expect(screen.getByLabelText('Пароль')).toBeTruthy()
})
