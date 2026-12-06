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
        store.getSettings();
    },
});
