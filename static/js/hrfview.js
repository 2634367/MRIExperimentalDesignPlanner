// The HRF screen: the shape of the response every graph in the app models
// (trial responses, run efficiency, the report), how long an event takes to
// fade, and which phases are modelled. The sliders redraw the curve as they
// move and save when let go.
const HrfView = {
  name: "hrf",

  render( root ) {
    const doc = Doc.doc;
    root.replaceChildren();
    root.appendChild( Ui.muted( Ui.t( "hrf.description" ) ) );

    const row = Dom.el( "div" , { class: "row g-4" } );
    const controls = Dom.el( "div" , { class: "col-lg-4" } );
    const plotCol = Dom.el( "div" , { class: "col-lg-8" } );
    const caption = Dom.el( "div" , { class: "small text-body-secondary mt-1" } );
    let draft = Object.assign( {} , doc.hrf );
    let plot = null;
    const formula = Dom.el( "div" );
    const drawPlot = () => {
      this.fillFormula( formula , draft );
      plot = this.plot( draft );
      plotCol.replaceChildren( plot.element , caption , Charts.downloads( ( light ) => plot.svg( light , true ) , "hrf" ) );
      const marks = Hrf.landmarks( draft );
      caption.textContent = Ui.t( "hrf.caption" ).replace( "{peak}" , marks.peak.t.toFixed( 1 ) ).replace( "{trough}" , marks.trough.t.toFixed( 1 ) )
        .replace( "{ratio}" , draft.undershoot_ratio ).replace( "{span}" , draft.span );
    };
    Object.keys( Schema.HRF_DEFAULTS ).forEach( ( field ) => {
      const [ min , max , step ] = Schema.HRF_RANGES[ field ];
      const value = Dom.el( "span" , { class: "hrf-value" , text: String( doc.hrf[ field ] ) } );
      const range = Dom.el( "input" , { class: "form-range" , attrs: { type: "range" , min: String( min ) , max: String( max ) , step: String( step ) , "data-key": "hrf." + field } } );
      range.value = String( doc.hrf[ field ] );
      range.disabled = Doc.readOnly;
      range.id = "hrf_" + field;
      range.addEventListener( "input" , () => {
        draft = Object.assign( {} , draft , { [ field ]: Number( range.value ) } );
        value.textContent = range.value;
        drawPlot();
      } );
      range.addEventListener( "change" , () => Doc.change( Ui.t( "undo.hrf_changed" ) , ( d ) => { d.hrf[ field ] = Number( range.value ); } , { merge: true } ) );
      controls.appendChild( Dom.el( "div" , { class: "mb-2" , children: [
        Dom.el( "label" , { class: "form-label small mb-0 d-flex justify-content-between" , attrs: { for: range.id } , children: [ Dom.el( "span" , { text: Ui.t( "hrf." + field ) } ) , value ] } ),
        range,
        Dom.el( "div" , { class: "form-text mt-0" , text: Ui.t( "hrf." + field + "_help" ) } ),
      ] } ) );
    } );
    const canonical = Object.keys( Schema.HRF_DEFAULTS ).every( ( k ) => doc.hrf[ k ] === Schema.HRF_DEFAULTS[ k ] );
    controls.appendChild( Ui.button( Ui.t( "hrf.reset" ) , "arrow-counterclockwise" , () => Doc.change( Ui.t( "undo.hrf_reset" ) , ( d ) => {
      d.hrf = Object.assign( {} , Schema.HRF_DEFAULTS );
    } , { toast: true } ) , { editOnly: true , disabled: canonical , small: true } ) );
    row.appendChild( controls );
    row.appendChild( plotCol );
    root.appendChild( Ui.section( Ui.t( "hrf.shape" ) , row ) );
    root.appendChild( Ui.section( Ui.t( "hrf.formula" ) , formula , { help: Ui.t( "hrf.formula_help" ) } ) );
    drawPlot();

    // How long an event of each length takes to settle.
    root.appendChild( Ui.section( Ui.t( "hrf.recovery" ) , Tables.view( Tables.recovery( doc ) , { class: "table-numbers" } ) , { help: Ui.t( "hrf.recovery_help" ) } ) );

    // What is modelled.
    const regs = Efficiency.regressors( doc );
    const modelled = Dom.el( "div" );
    if ( !regs.length ) {
      modelled.appendChild( Ui.empty( Ui.t( "hrf.none_modelled" ) ) );
    } else {
      const list = Dom.el( "div" , { class: "list-group" } );
      regs.forEach( ( reg ) => {
        const swatch = Dom.el( "span" , { class: "swatch" } );
        swatch.style.background = reg.trial_type.color;
        const span = Timing.span( reg.phase.duration , doc.scanner.tr );
        list.appendChild( Dom.el( "a" , { class: "list-group-item list-group-item-action d-flex align-items-center gap-2" , attrs: { href: Nav.url( "trials" , reg.trial_type.id ) } ,
          on: { click: () => Trials.focus( reg.trial_type.id ) } , children: [
            swatch , Dom.el( "span" , { class: "flex-grow-1" , text: reg.label } ),
            Dom.el( "span" , { class: "small text-body-secondary" , text: Timing.describe( span ) + " · " + Ui.t( "hrf.fades_in" ).replace( "{s}" , Hrf.decayTime( span.mean , 0.1 , doc.hrf ).toFixed( 1 ) ) } ),
          ] } ) );
      } );
      modelled.appendChild( list );
    }
    root.appendChild( Ui.section( Ui.t( "hrf.modelled" ) , modelled , { help: Ui.t( "hrf.modelled_help" ) } ) );
  },

  // The same curve as maths and as Python, filled with p's numbers, so it can
  // be checked or reproduced outside the app. The LaTeX is rendered with
  // KaTeX when that is loaded, and shown as its source otherwise.
  fillFormula( root , p ) {
    const marks = Hrf.landmarks( p );
    const blocks = [
      { title: Ui.t( "hrf.formula_hrf" ) , tex: this.texHrf( p ) },
      { title: Ui.t( "hrf.formula_scaled" ) , tex: this.texScaled( p , marks.peak.v ) , note: Ui.t( "hrf.formula_cite" ) },
      { title: Ui.t( "hrf.formula_event" ) , tex: this.texEvent() },
    ];
    root.replaceChildren();
    blocks.forEach( ( b ) => {
      const math = Dom.el( "div" , { class: "hrf-math" } );
      if ( window.katex ) {
        try {
          window.katex.render( b.tex , math , { displayMode: true , throwOnError: false } );
        } catch ( error ) {
          math.textContent = b.tex;
        }
      } else {
        math.textContent = b.tex;
      }
      root.append( Dom.el( "div" , { class: "small fw-semibold mt-3" , text: b.title } ) , math , this.copyBox( b.tex , "LaTeX" ) );
      if ( b.note ) root.appendChild( Ui.muted( b.note ) );
    } );
    root.appendChild( Ui.muted( Ui.t( "hrf.formula_peak" )
      .replaceAll( "{mode}" , this.num( p.peak_delay - p.peak_dispersion ) ).replaceAll( "{delay}" , this.num( p.peak_delay ) )
      .replaceAll( "{dispersion}" , this.num( p.peak_dispersion ) ).replaceAll( "{peak}" , marks.peak.t.toFixed( 1 ) )
      .replaceAll( "{umode}" , this.num( p.undershoot_delay - p.undershoot_dispersion ) ).replaceAll( "{trough}" , marks.trough.t.toFixed( 1 ) ) ) );
    root.append( Dom.el( "div" , { class: "small fw-semibold mt-3 mb-1" , text: Ui.t( "hrf.formula_python" ) } ) , this.copyBox( this.python( p ) , "Python" ) );
  },

  copyBox( text , language ) {
    const code = Dom.el( "pre" , { class: "hrf-code" , text: text } );
    return Dom.el( "div" , { class: "hrf-code-box mb-2" , children: [
      code,
      Ui.button( Ui.t( "ui.copy" ) + " " + language , "clipboard" , () => Dom.copy( code ) , { small: true } ),
    ] } );
  },

  // Numbers as plain as they will go: 6, not 6.00; 0.35, not 0.35000001.
  num( x ) {
    return String( Math.round( x * 1000 ) / 1000 );
  },

  texHrf( p ) {
    const n = ( x ) => this.num( x );
    return [
      "\\begin{aligned}",
      "h(t) &= \\frac{t^{a_1-1}\\,e^{-t/b_1}}{\\Gamma(a_1)\\,b_1^{a_1}} \\;-\\; \\frac{1}{c}\\,\\frac{t^{a_2-1}\\,e^{-t/b_2}}{\\Gamma(a_2)\\,b_2^{a_2}}, \\qquad 0 \\le t \\le " + n( p.span ) + " \\\\",
      "a_1 &= \\tfrac{" + n( p.peak_delay ) + "}{" + n( p.peak_dispersion ) + "},\\; b_1 = " + n( p.peak_dispersion ) +
        ", \\quad a_2 = \\tfrac{" + n( p.undershoot_delay ) + "}{" + n( p.undershoot_dispersion ) + "},\\; b_2 = " + n( p.undershoot_dispersion ) +
        ", \\quad c = " + n( p.undershoot_ratio ),
      "\\end{aligned}",
    ].join( "\n" );
  },

  // h over its own peak, with the constants folded into one coefficient per
  // term: the form papers print (Chen et al. 2023, Fig. 1B, writes the
  // canonical HRF as 5.7 t^5 e^-t / Gamma(6) - 0.95 t^15 e^-t / Gamma(16)).
  texScaled( p , peak ) {
    const n = ( x ) => this.num( x );
    const a1 = p.peak_delay / p.peak_dispersion;
    const a2 = p.undershoot_delay / p.undershoot_dispersion;
    const k1 = 1 / ( ( peak || 1 ) * Math.pow( p.peak_dispersion , a1 ) );
    const k2 = 1 / ( ( peak || 1 ) * p.undershoot_ratio * Math.pow( p.undershoot_dispersion , a2 ) );
    const decay = ( b ) => ( b === 1 ? "e^{-t}" : "e^{-t/" + n( b ) + "}" );
    const coef = ( k ) => String( Math.round( k * 100 ) / 100 );
    return "\\frac{h(t)}{\\max_s h(s)} = " + coef( k1 ) + "\\,\\frac{t^{" + n( a1 - 1 ) + "}\\," + decay( p.peak_dispersion ) + "}{\\Gamma(" + n( a1 ) + ")}" +
      " \\;-\\; " + coef( k2 ) + "\\,\\frac{t^{" + n( a2 - 1 ) + "}\\," + decay( p.undershoot_dispersion ) + "}{\\Gamma(" + n( a2 ) + ")}";
  },

  texEvent() {
    return [
      "\\begin{aligned}",
      "x(t) &= \\frac{H(t - t_0) - H(t - t_0 - D)}{\\max_s h(s)}, \\qquad H(\\tau) = \\int_0^{\\tau} h(s)\\,ds",
      "\\end{aligned}",
    ].join( "\n" );
  },

  python( p ) {
    const n = ( x ) => this.num( x );
    return [
      "import numpy as np",
      "from scipy.stats import gamma",
      "",
      "# This experiment's HRF model",
      "peak_delay, peak_dispersion = " + n( p.peak_delay ) + ", " + n( p.peak_dispersion ),
      "undershoot_delay, undershoot_dispersion = " + n( p.undershoot_delay ) + ", " + n( p.undershoot_dispersion ),
      "undershoot_ratio = " + n( p.undershoot_ratio ),
      "span, dt = " + n( p.span ) + ", " + Hrf.DT,
      "",
      "t = np.arange(0, span + dt / 2, dt)",
      "",
      "def hrf(t):",
      "    peak = gamma.pdf(t, peak_delay / peak_dispersion, scale=peak_dispersion)",
      "    dip = gamma.pdf(t, undershoot_delay / undershoot_dispersion, scale=undershoot_dispersion)",
      "    return peak - dip / undershoot_ratio",
      "",
      "h = hrf(t)",
      "i = h.argmax()",
      "print(f\"peaks at {t[i]:.1f} s, undershoot deepest at {t[i + h[i:].argmin()]:.1f} s\")",
      "",
      "# Predicted response to an event lasting `duration` s from `onset`, as the",
      "# app draws it: the HRF's running integral minus itself `duration` later,",
      "# over the HRF's peak.",
      "H = np.concatenate([[0], np.cumsum((h[1:] + h[:-1]) / 2 * dt)]) / h.max()",
      "",
      "def response(times, onset, duration):",
      "    at = lambda x: np.interp(x, t, H, left=0, right=H[-1])",
      "    return at(times - onset) - at(times - onset - duration)",
      "",
      "# Plot the HRF (scaled to a peak of 1, as on this page):",
      "# import matplotlib.pyplot as plt",
      "# plt.plot(t, h / h.max()); plt.xlabel(\"seconds\"); plt.show()",
    ].join( "\n" );
  },

  plot( p ) {
    const t = [];
    for ( let x = 0; x <= p.span + 1e-9; x += 0.1 ) t.push( Math.round( x * 10 ) / 10 );
    const marks = Hrf.landmarks( p );
    const scale = marks.peak.v || 1;
    const values = t.map( ( x ) => Hrf.shape( x , p ) / scale );
    return Charts.linePlot( {
      t: t , height: 260 , title: Ui.t( "hrf.shape" ) ,
      series: [ { label: Ui.t( "hrf.response" ) , values: values , width: 2.2 } ],
      vlines: [
        { x: marks.peak.t , label: Ui.t( "hrf.peak_at" ).replace( "{s}" , marks.peak.t.toFixed( 1 ) ) , series: 1 },
        { x: marks.trough.t , label: Ui.t( "hrf.undershoot_at" ).replace( "{s}" , marks.trough.t.toFixed( 1 ) ) , series: 2 , row: 1 },
      ],
    } );
  },
};
