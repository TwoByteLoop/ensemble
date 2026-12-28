"""Probe AV safeguards through the actual offline card and synthetic transitions."""

from browser_helpers import launch, make, sync_playwright

with sync_playwright() as playwright:
    browser = launch(playwright)
    errors = []

    def observe(page):
        """Record script errors and stop the offline preview from contacting a network host."""
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.route("http://**/*", lambda route: route.abort())
        page.route("https://**/*", lambda route: route.abort())

    page = make(browser, w=390, h=844, observe=observe)
    # Run this JavaScript inside the page. The simulated service records what the card would
    # have sent to a real player.
    result = page.evaluate(
        """async () => {
        const results = [], key = ui.d.order[0], av = ui.d.pages[key].av;
        const orig = ui.service.bind(ui), sends=[];
        ui.service = async (service, payload) => {sends.push([service,payload])};
        const act = (name,arg='') => ui.act(name+':'+key+(arg?':'+arg:''));
        const check = (name,ok) => results.push([name,!!ok]);
        const panel = () => ui.stack.at(-1)?.[0];
        const text = () => ui.$('#sheet').innerText;
        const child = sel => ui.$('#sheet '+sel);
        const state = id => ui.h.states[av[id]];
        const source = async name => {
          ui.hide(); ui.go(key);
          state('tv').state='on';
          state('tv').attributes.source=av.ports[name] || name;
          if(['apple','google'].includes(name))state(name).state='playing';
          ui.paint();await act('pick');
        };
        await source('google');
        await act('start','netflix');
        check('AV2 · explain missing route',panel()==='confirm' &&
          /Netflix/.test(text()) && /Google TV/.test(text()) && /Apple TV/.test(text()) &&
          /Open on Apple TV/.test(text()));
        await ui.act('back');
        check('AV2 · Cancel preserves player',!sends.length && ui.media(key).dest==='google' && panel()==='pick');
        await act('proceed','google');
        check('AV2 · cancelled consent cannot replay',!sends.length);
        sends.length=0;
        await source('Unknown input 1');
        await act('start','netflix');
        check('AV2 · awake unmapped input waits',panel()==='confirm' && !sends.length &&
          /unknown|unrecognized|cannot identify|unconfirmed/i.test(text()) &&
          /Open on Apple TV/.test(text()));
        state('tv').attributes.source='Unknown input 2';
        await act('proceed','tv');
        check('AV2 · changing unmapped input invalidates consent',!sends.length);
        sends.length=0;
        await source('Unknown input 1');
        await act('start','apple');
        check('AV2 · Watch On also protects unknown input',panel()==='confirm' && !sends.length);
        sends.length=0;
        await source('google');
        await act('start','netflix');
        const old=av.destinations.netflix;
        av.destinations.netflix=[];
        await act('proceed','google');
        check('AV2 · invalidated target cannot launch',!sends.length);
        av.destinations.netflix=old;
        sends.length=0;
        await source('google');
        await act('start','netflix');
        await act('proceed','google');
        check('AV2 · confirmed launch pins origin and target',
          sends.length===1 && sends[0][1].via==='apple' && sends[0][1].expected_source==='google');
        sends.length=0;
        state('google').state='off';
        await source('apple'); await act('sources');
        check('AV3 · active equipment actions',
          child('[data-a="remote:'+key+'"]') && child('[data-a="key:'+key+':apple:home"]') &&
          !child('[data-a^="start:"]') && !child('.volume'));
        await act('hardware','google:wake');
        check('AV3 · identify CEC power risk',panel()==='confirm' && /Google TV/.test(text()) &&
          /wake/i.test(text()) && /CEC/.test(text()) && !sends.length);
        await ui.act('back');
        check('AV3 · cancelling hardware leaves it alone',!sends.length);
        await source('apple');await act('remote');
        state('appleRemote').state='unavailable';ui.draw(true);
        const keys=Array.from(ui.shadowRoot.querySelectorAll('#sheet .remoteBtns button'));
        check('13D · retain disabled keys and pad',keys.length===4 &&
          keys.every(k=>k.disabled) && child('.pad')?.disabled);
        await act('key','apple:ok');
        check('13D · disabled action cannot dispatch',!sends.length);
        state('appleRemote').state='off';ui.draw(true);
        check('13D · restore supported positions',!child('.pad')?.disabled);
        const meta=state('apple').attributes;
        meta.media_title='com.netflix';meta.app_name='Netflix';
        check('AV1 · two-part identifiers hidden',ui.media(key).title==='Netflix');
        meta.media_title='';meta.app_name='';meta.source='';
        ui.draw(true);
        check('AV1 · fallback retains source',child('.track').innerText.includes('Apple TV'));
        if(av.audio){
          const bar=ui.h.states[av.audio.entity];
          bar.attributes.supported_features=0;
          check('AV4 · unsupported paths hidden',!ui.volume(key));
          bar.state='unavailable';
          const recovery=av.audio.fallback?'Devices':av.audio.ir?'the IR remote':'the player';
          check('AV4 · outage includes recovery',ui.volume(key).includes('Check '+recovery));
        }
        ui.service=async()=>{throw Error('No feedback')};
        await source('apple');await act('off');
        check('AV3 · unconfirmed Off recovery',panel()==='recovery' &&
          /power off unconfirmed/i.test(text()) && child('[data-a="sources:'+key+'"]'));
        ui.service=async()=>{};
        await source('google');await act('off');
        check('AV3 · accepted shutdown without Off evidence remains unconfirmed',
          panel()==='recovery' && /power off unconfirmed/i.test(text()));
        ui.service=async (service,payload)=>{ui.d.pages[key].av.launchId=payload.launch_id};
        await source('apple');await act('start','google');
        check('AV3 · late mismatched input never opens Remote',panel()!=='remote');
        ui.service=orig;
        return results;
        }"""
    )
    # Keep the label for every check so one failed action does not hide the remaining results.
    for label, ok in result:
        print("PASS" if ok else "FAIL", label)
        if not ok:
            errors.append(label)
    browser.close()
    if errors:
        raise AssertionError(errors)
