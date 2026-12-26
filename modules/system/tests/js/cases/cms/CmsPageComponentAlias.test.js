import FakeDom from '../../helpers/FakeDom';

jest.setTimeout(5000);

// The inspector fires hiding.oc.inspector with the values being edited before it applies them to the component,
// so the duplicate-alias check must look at those values, not at the ones already stored on the component.
describe('CMS page component alias check', function () {
    function cell(alias) {
        var values = JSON.stringify({ 'oc.alias': alias }).replace(/"/g, '&quot;');

        return '<div class="layout-cell">'
            + '<div class="layout-relative" data-inspectable>'
            + '<span class="alias">' + alias + '</span>'
            + '<input type="hidden" name="component_properties[]" data-inspector-values value="' + values + '">'
            + '<input type="hidden" name="component_aliases[]" value="' + alias + '">'
            + '</div>'
            + '</div>';
    }

    function build() {
        return FakeDom
            .new()
            .addScript([
                'modules/backend/assets/js/vendor/jquery.min.js',
                'modules/system/assets/ui/js/foundation.baseclass.js',
                'modules/system/tests/js/fixtures/cms/CmsPageStubs.js',
                'modules/cms/assets/js/winter.cmspage.js',
            ])
            .render(
                '<div id="cms-master-tabs"><div class="tab-content"><div class="tab-pane active">'
                + '<div class="control-componentlist"><div class="layout">'
                + cell('demoTodo') + cell('demoTodo2')
                + '</div></div>'
                + '</div></div></div>'
            )
            .then(function (dom) {
                // CmsPage binds its handlers on document ready.
                return new Promise(function (resolve) {
                    dom.window.jQuery(function () {
                        resolve(dom);
                    });
                });
            });
    }

    // Close the second component's inspector with the given alias typed in, as the inspector wrapper does.
    function closeSecondWith(dom, alias) {
        var $ = dom.window.jQuery,
            alerts = [],
            event = $.Event('hiding.oc.inspector');

        dom.window.alert = function (message) {
            alerts.push(message);
        };

        expect($._data(dom.window.document, 'events')['hiding']).toBeDefined();
        $('[data-inspectable]').eq(1).trigger(event, [{ values: { 'oc.alias': alias } }]);

        return { refused: event.isDefaultPrevented(), alerts: alerts };
    }

    it('refuses an alias another component already uses', function (done) {
        build().then(function (dom) {
            try {
                var result = closeSecondWith(dom, 'demoTodo');

                expect(result.refused).toBe(true);
                expect(result.alerts).toEqual(['The component alias "demoTodo" is already used.']);
                done();
            } catch (e) {
                done(e);
            }
        });
    });

    it('accepts a new unique alias', function (done) {
        build().then(function (dom) {
            try {
                var result = closeSecondWith(dom, 'todoList');

                expect(result.refused).toBe(false);
                expect(result.alerts).toEqual([]);
                done();
            } catch (e) {
                done(e);
            }
        });
    });

    it('accepts keeping the component\'s own alias', function (done) {
        build().then(function (dom) {
            try {
                var result = closeSecondWith(dom, 'demoTodo2');

                expect(result.refused).toBe(false);
                expect(result.alerts).toEqual([]);
                done();
            } catch (e) {
                done(e);
            }
        });
    });
});
