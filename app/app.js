try {
    require('@tencent-ai/workbuddy-analytics').init({ applicationId: '__WORKBUDDY_APPLICATION_ID__' });
} catch (_) {}

App({
    globalData: {
        appName: '差旅流水单',
    },

    onLaunch() {
        // 首次启动时生成一次默认补贴标准，避免记补贴时无档可选
        const store = require('./utils/store');
        const settings = store.getSettings();

        // 续排系统通知：有起止日期或间隔 > 1 天的配置只预排 60 天，
        // 每次打开 App 顺手续上，避免长期不打开导致提醒断档。
        // ask=true 只在「还没决定过」时才会真弹一次权限框，
        // 已经授权或已拒绝都不会重复打扰。
        const notify = require('./utils/notify');
        notify.sync(settings.reminder, { ask: true });
    },
});
