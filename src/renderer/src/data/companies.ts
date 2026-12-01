import { backendPoll, usePolled } from './polled'
import { updatePersistent } from './persist'
import type { CompaniesView } from '../../../shared/companies'
import type { CompanyHome } from '../../../shared/company-home'

export function useCompanyHome(id: string) {
  return usePolled<CompanyHome | null>(`companies.home:${id}`, backendPoll<CompanyHome | null>('companies.home', id), 30_000)
}

export const COMPANY_KEY = 'companies.selected'
export const COMPANY_CHAT_KEY = 'companies.chat'
export const COMPANY_WIDTH_KEY = 'companies.chatWidth'
export const companyCameraKey = (id: string) => `companies.camera:${id}`

export function useCompanies() {
  return usePolled<CompaniesView | null>('companies.view', backendPoll<CompaniesView | null>('companies.view'), 15_000)
}

export function openCompany(company: string | null, agent?: string | null): void {
  if (company) updatePersistent<string | null>(COMPANY_KEY, null, company)
  if (agent !== undefined) updatePersistent<string | null>(COMPANY_CHAT_KEY, null, agent)
  window.location.hash = '/companies'
}
