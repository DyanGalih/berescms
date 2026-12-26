/*
 * Stubs for loading modules/cms/assets/js/winter.cmspage.js in isolation.
 *
 * CmsPage asks Snowboard for the widget handler when it is created and
 * listens for code editors once the document is ready.
 */
window.Snowboard = {
    'backend.ui.widgetHandler': function () {
        return {};
    },
    on: function () {},
};
