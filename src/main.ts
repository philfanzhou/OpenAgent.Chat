import { createPinia } from 'pinia'
import { workspaceRouter } from './app/useWorkspacePage'
import { createApp } from 'vue'
import { ElCheckbox, ElCheckboxGroup, ElDatePicker, ElDropdown, ElDropdownItem, ElDropdownMenu, ElAside, ElButton, ElContainer, ElDialog, ElForm, ElFormItem, ElInput, ElInputNumber, ElLoading, ElMain, ElOption, ElPagination, ElResult, ElScrollbar, ElSelect, ElTag, ElTooltip } from 'element-plus'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
// Geist fonts — Latin/numbers (SIL OFL, commercial-free)
import '@fontsource/geist/latin-400.css'
import '@fontsource/geist/latin-500.css'
import '@fontsource/geist/latin-600.css'
import '@fontsource/geist/latin-700.css'
import '@fontsource/geist-mono/latin-400.css'
import '@fontsource/geist-mono/latin-500.css'
import './theme.css'
import './workspace.css'
import App from './App.vue'

const router = workspaceRouter()
const app = createApp(App)
  .use(createPinia())
  .use(router)
  .use(ElDropdown)
  .use(ElDropdownItem)
  .use(ElDropdownMenu)
  .use(ElAside)
  .use(ElButton)
  .use(ElCheckbox)
  .use(ElCheckboxGroup)
  .use(ElContainer)
  .use(ElDatePicker)
  .use(ElDialog)
  .use(ElForm)
  .use(ElFormItem)
  .use(ElInput)
  .use(ElInputNumber)
  .use(ElLoading)
  .use(ElMain)
  .use(ElOption)
  .use(ElPagination)
  .use(ElResult)
  .use(ElScrollbar)
  .use(ElSelect)
  .use(ElTag)
  .use(ElTooltip)
void router.isReady().then(() => app.mount('#app'))
