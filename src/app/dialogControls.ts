import type { App } from 'vue'
import {
  ElAlert,
  ElCheckTag,
  ElCheckbox,
  ElCollapse,
  ElCollapseItem,
  ElDescriptions,
  ElDescriptionsItem,
  ElEmpty,
  ElForm,
  ElFormItem,
  ElInputNumber,
  ElPagination,
  ElRadioButton,
  ElRadioGroup,
  ElResult,
  ElSkeleton,
  ElSwitch,
  ElTabPane,
  ElTable,
  ElTableColumn,
  ElTabs,
} from 'element-plus'

export function installDialogControls(app: App) {
  app
    .use(ElAlert)
    .use(ElCheckTag)
    .use(ElCheckbox)
    .use(ElCollapse)
    .use(ElCollapseItem)
    .use(ElDescriptions)
    .use(ElDescriptionsItem)
    .use(ElEmpty)
    .use(ElForm)
    .use(ElFormItem)
    .use(ElInputNumber)
    .use(ElPagination)
    .use(ElRadioButton)
    .use(ElRadioGroup)
    .use(ElResult)
    .use(ElSkeleton)
    .use(ElSwitch)
    .use(ElTabPane)
    .use(ElTable)
    .use(ElTableColumn)
    .use(ElTabs)
}
