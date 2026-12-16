import { createApp } from 'vue'
import { ElRadioGroup, ElRadioButton, ElDropdown, ElDropdownItem, ElDropdownMenu, ElAside, ElButton, ElContainer, ElDialog, ElInput, ElLoading, ElMain, ElOption, ElScrollbar, ElSelect, ElTag } from 'element-plus'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
// Geist fonts — Latin/numbers (SIL OFL, commercial-free)
import '@fontsource/geist/latin-400.css'
import '@fontsource/geist/latin-500.css'
import '@fontsource/geist/latin-600.css'
import '@fontsource/geist/latin-700.css'
import '@fontsource/geist-mono/latin-400.css'
import '@fontsource/geist-mono/latin-500.css'
// Use installed CJK fonts to avoid downloading many subsets for the workspace.
import './theme.css'
import './workspace.css'
import App from './App.vue'

createApp(App)
  .use(ElRadioGroup)
  .use(ElRadioButton)
  .use(ElDropdown)
  .use(ElDropdownItem)
  .use(ElDropdownMenu)
  .use(ElAside)
  .use(ElButton)
  .use(ElContainer)
  .use(ElDialog)
  .use(ElInput)
  .use(ElLoading)
  .use(ElMain)
  .use(ElOption)
  .use(ElScrollbar)
  .use(ElSelect)
  .use(ElTag)
  .mount('#app')
