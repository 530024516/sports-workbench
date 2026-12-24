/**
 * 报名管理页面入口：只挂载新版【组别与单位树 + 运动员表格】
 * 旧版总览与分组页已移除，统一由 registration-manager.js 实现与渲染。
 */
'use strict';

Layout.init('registration', '运动会报名管理', '报名管理');

const pageContent = document.getElementById('page-content');
pageContent.innerHTML = '<section id="registrationManager" class="registration-manager"></section>';

if (typeof RegistrationManager !== 'undefined') {
  RegistrationManager.render();
}

// 兼容赛事总览页「导出报名模板」快捷入口（PRINT_ACTION_FN.export）
function exportRegistrationTemplateExcel() {
  if (typeof downloadRegistrationTemplateExcel === 'function') return downloadRegistrationTemplateExcel();
  return null;
}

function downloadRegistrationTemplate() {
  if (typeof downloadRegistrationTemplateExcel === 'function') return downloadRegistrationTemplateExcel();
  return null;
}
