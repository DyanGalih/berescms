import FakeDom from '../../helpers/FakeDom';

jest.setTimeout(5000);

// The colour picker stores the chosen colour when its picker closes and then dispatches its own `change` event on the
// widget root (.field-colorpicker). That event does not bubble. The text box inside the widget also fires a native
// `change` on blur, before the colour is stored, so a preview built from it shows the previous colour.
describe('Mail branding preview refresh', function () {
    const build = () => FakeDom
        .new()
        .addScript([
            'modules/backend/assets/js/vendor/jquery.min.js',
            'modules/system/assets/js/framework.js',
            'modules/system/assets/js/mailbrandsettings/mailbrandsettings.js',
        ])
        .render(
            '<form id="brandSettingsForm">'
            + '<div class="field-colorpicker" data-control="colorpicker">'
            + '<input type="text" class="color-value" value="#f5f8fa">'
            + '<input type="hidden" name="MailBrandSetting[body_bg]" value="#123456">'
            + '</div>'
            + '</form>'
            + '<div id="mailPreviewContainer"></div>'
        )
        .then((dom) => {
            const requests = [];

            // Stands in for the AJAX framework: records each request and answers with a preview of the posted colour.
            dom.window.jQuery.fn.request = function (handler) {
                const colour = dom.window.document.querySelector('[name="MailBrandSetting[body_bg]"]').value;
                requests.push({ handler, colour });

                return {
                    done(callback) {
                        callback({ previewHtml: '<p>' + colour + '</p>' });
                        return this;
                    },
                };
            };

            dom.window.createPreviewContainer(
                dom.window.document.getElementById('mailPreviewContainer'),
                '<p>initial</p>'
            );

            return { dom, requests };
        });

    it('refreshes the preview when the colour picker reports a change', function (done) {
        build().then(({ dom, requests }) => {
            try {
                const widget = dom.window.document.querySelector('.field-colorpicker');
                widget.dispatchEvent(new dom.window.Event('change'));

                expect(requests).toEqual([{ handler: 'onUpdateSampleMessage', colour: '#123456' }]);
                expect(dom.window.document.getElementById('mailPreviewContainer').srcdoc).toBe('<p>#123456</p>');

                done();
            } catch (error) {
                done(error);
            }
        }).catch((error) => {
            done(error);
        });
    });

    it('does not request a preview for the text box change, which comes before the colour is stored', function (done) {
        build().then(({ dom, requests }) => {
            try {
                const textBox = dom.window.document.querySelector('.field-colorpicker .color-value');
                textBox.dispatchEvent(new dom.window.Event('change', { bubbles: true }));

                expect(requests).toEqual([]);
                expect(dom.window.document.getElementById('mailPreviewContainer').srcdoc).toBe('<p>initial</p>');

                done();
            } catch (error) {
                done(error);
            }
        }).catch((error) => {
            done(error);
        });
    });
});
