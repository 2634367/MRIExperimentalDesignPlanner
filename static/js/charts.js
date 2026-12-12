// Hand-built SVG charts: a line plot that zooms and pans, a bar chart, and a
// card that offers any figure as an SVG or PNG download. There is no chart
// library: the CSP allows only this origin's scripts and no inline styles,
// so every colour and font is a presentation attribute. That also makes
// an exported SVG look exactly like the one on screen.
//
// Colours come from the palettes below rather than CSS, so a figure can be
// drawn in the light palette for a download even while the page is dark.
const Charts = {
  NS: "http://www.w3.org/2000/svg",
  FONT: "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
  LIGHT: {
    background: "#ffffff" , text: "#1f2328" , muted: "#59636e" , grid: "#e6e9ed" , axis: "#8c959f" , band: "#1f5fd6" ,
    series: [ "#1f5fd6" , "#d9622b" , "#2a9d6f" , "#8e44ad" , "#c0392b" , "#8a7a00" ],
  },
  DARK: {
    background: "#191c21" , text: "#e6e8eb" , muted: "#9aa4b0" , grid: "#2c3138" , axis: "#6b7480" , band: "#6ea0ff" ,
    series: [ "#6ea0ff" , "#f08a55" , "#4cc493" , "#b57bd6" , "#e8665a" , "#c9b739" ],
  },
  // Zoom windows survive the screen repainting after every edit.
  views: new Map(),
  // The curves hidden on each plot, by spec.hideKey (else spec.key).
  hidden: new Map(),

  palette( light ) {
    return light || document.documentElement.getAttribute( "data-bs-theme" ) !== "dark" ? this.LIGHT : this.DARK;
  },

  node( tag , attrs , parent ) {
    const el = document.createElementNS( this.NS , tag );
    Object.entries( attrs || {} ).forEach( ( [ k , v ] ) => { if ( v != null ) el.setAttribute( k , String( v ) ); } );
    if ( parent ) parent.appendChild( el );
    return el;
  },

  text( parent , x , y , value , attrs ) {
    const el = this.node( "text" , Object.assign( { x: x , y: y , "font-size": 11 } , attrs || {} ) , parent );
    el.textContent = value;
    return el;
  },

  svg( width , height , pal ) {
    const svg = this.node( "svg" , {
      xmlns: this.NS , viewBox: "0 0 " + width + " " + height , width: width , height: height ,
      "font-family": this.FONT , class: "chart-svg" , role: "img",
    } );
    this.node( "rect" , { x: 0 , y: 0 , width: width , height: height , fill: pal.background } , svg );
    return svg;
  },

  // A round tick step giving about `target` ticks over range.
  niceStep( range , target ) {
    const raw = range / ( target || 6 );
    if ( !( raw > 0 ) ) return 1;
    const base = Math.pow( 10 , Math.floor( Math.log10( raw ) ) );
    return [ 1 , 2 , 2.5 , 5 , 10 ].map( ( m ) => m * base ).find( ( s ) => s >= raw ) || 10 * base;
  },

  number( x ) {
    const r = Math.round( x * 1000 ) / 1000;
    return String( r );
  },

  // -- the line plot ------------------------------------------------------
  //
  // spec: { key, height, t[], series[{ label, values[], color?, width?, dash? }],
  //         bands[{ x0, x1, series? }], vlines[{ x, label?, series?, color?, dash?, row?, bottom? }],
  //         (bottom: label just above the x axis, clear of marker labels),
  //         markers[{ x, y, label?, series? }], xLabel, zoom (bool),
  //         onDraw() (after each redraw: a zoom, pan, resize or curve toggle),
  //         areas[{ values[], color{ light, dark }, opacity?, series? }] (filled
  //         between 0 and values, under the curves),
  //         ghosts[{ values[], series }] (faint dashed curves in a series' colour,
  //         hidden with it, not in the legend or the readout),
  //         keys[{ label, color{ light, dark }, opacity?, dash? }] (legend swatches for
  //         areas; dash: a dashed line in the text colour, for the ghosts),
  //         notes[{ text, series? }] (lines of numbers under an exported copy only),
  //         buttons[{ text, icon, run(view) }], light (bool), width?, hideKey?,
  //         window?[ x0, x1 ] (the view it opens on), y?[ lo, hi ] (a fixed value range),
  //         colorKey? (false: no legend row on an exported copy) }
  // Returns { element, svg(light, visible), shown(i), setShown(i, on), onChange(fn) } --
  // svg() draws a fresh copy for export, without the curves hidden on screen.
  linePlot( spec ) {
    const wrap = Dom.el( "div" , { class: "chart" } );
    const host = Dom.el( "div" , { class: "chart-host" } );
    const readout = Dom.el( "div" , { class: "chart-readout small text-body-secondary" , text: " " } );
    const t = spec.t;
    const full = [ t[ 0 ] , t[ t.length - 1 ] ];
    const saved = spec.key && this.views.get( spec.key );
    // spec.window, if given, is the view a chart opens on ([ x0 , x1 ]).
    const start = spec.window ? [ Math.max( full[ 0 ] , spec.window[ 0 ] ) , Math.min( full[ 1 ] , spec.window[ 1 ] ) ] : full;
    const view = saved && saved.full[ 0 ] === full[ 0 ] && saved.full[ 1 ] === full[ 1 ] ? saved : { x0: start[ 0 ] , x1: start[ 1 ] , full: full };
    const remember = () => { if ( spec.key ) this.views.set( spec.key , view ); };
    // Clicking a legend item (or a table's checkbox) hides or shows a curve.
    const hideKey = spec.hideKey || spec.key;
    const hidden = ( hideKey && this.hidden.get( hideKey ) ) || new Set();
    if ( hideKey ) this.hidden.set( hideKey , hidden );
    spec.hidden = hidden;
    const listeners = [];
    const clamp = () => {
      const span = Math.max( ( full[ 1 ] - full[ 0 ] ) / 200 , Math.min( full[ 1 ] - full[ 0 ] , view.x1 - view.x0 ) );
      view.x0 = Math.max( full[ 0 ] , Math.min( full[ 1 ] - span , view.x0 ) );
      view.x1 = view.x0 + span;
      remember();
    };
    const zoomBy = ( factor , centre ) => {
      const c = centre == null ? ( view.x0 + view.x1 ) / 2 : centre;
      view.x0 = c - ( c - view.x0 ) * factor;
      view.x1 = c + ( view.x1 - c ) * factor;
      clamp();
      draw();
    };
    // The zoom slider: 0 shows everything, 100 the narrowest span clamp()
    // allows, on a log scale so each step zooms by the same factor.
    const fullSpan = full[ 1 ] - full[ 0 ];
    const slider = spec.zoom ? Dom.el( "input" , { class: "form-range chart-zoom" , attrs: { type: "range" , min: 0 , max: 100 , step: 1 , "aria-label": I18n.get( "charts.zoom" ) } } ) : null;
    const sliderLevel = () => Math.round( ( Math.log( fullSpan / ( view.x1 - view.x0 ) ) / Math.log( 200 ) ) * 100 );
    let geometry = null;
    const draw = () => {
      const width = Math.max( 280 , Math.round( host.clientWidth || spec.width || 720 ) );
      const built = this.drawLines( spec , view , width , this.palette( spec.light ) );
      geometry = built.geometry;
      host.replaceChildren( built.svg );
      if ( slider && document.activeElement !== slider ) slider.value = sliderLevel();
      if ( spec.onDraw ) spec.onDraw();
    };

    if ( spec.zoom ) {
      const bar = Dom.el( "div" , { class: "chart-tools" } );
      bar.appendChild( Dom.el( "span" , { class: "small text-body-secondary" , text: I18n.get( "charts.zoom" ) } ) );
      slider.addEventListener( "input" , () => {
        const span = fullSpan / Math.pow( 200 , Number( slider.value ) / 100 );
        const c = ( view.x0 + view.x1 ) / 2;
        view.x0 = c - span / 2;
        view.x1 = c + span / 2;
        clamp();
        draw();
      } );
      bar.appendChild( slider );
      bar.appendChild( Ui.icon( "zoom-out" , I18n.get( "charts.zoom_out" ) , () => zoomBy( 1.6 ) ) );
      bar.appendChild( Ui.icon( "zoom-in" , I18n.get( "charts.zoom_in" ) , () => zoomBy( 1 / 1.6 ) ) );
      bar.appendChild( Ui.button( I18n.get( "charts.fit" ) , "arrows-angle-expand" , () => { view.x0 = full[ 0 ]; view.x1 = full[ 1 ]; clamp(); draw(); } , { small: true } ) );
      ( spec.buttons || [] ).forEach( ( b ) => bar.appendChild( Ui.button( b.text , b.icon , () => { b.run( view , full ); clamp(); draw(); } , { small: true } ) ) );
      bar.appendChild( Dom.el( "span" , { class: "small text-body-secondary ms-auto chart-hint" , text: I18n.get( "charts.hint" ) } ) );
      wrap.appendChild( bar );
      // Ctrl/⌘ + wheel (and a trackpad pinch, which arrives as one) zooms
      // around the pointer; a plain wheel still scrolls the page.
      host.addEventListener( "wheel" , ( event ) => {
        if ( !( event.ctrlKey || event.metaKey ) || !geometry ) return;
        event.preventDefault();
        zoomBy( event.deltaY > 0 ? 1.18 : 1 / 1.18 , geometry.timeAt( event ) );
      } , { passive: false } );
      host.addEventListener( "dblclick" , () => { view.x0 = full[ 0 ]; view.x1 = full[ 1 ]; clamp(); draw(); } );
      host.addEventListener( "pointerdown" , ( event ) => {
        if ( !geometry || event.button !== 0 ) return;
        const startX = event.clientX;
        const start = { x0: view.x0 , x1: view.x1 };
        const perPixel = ( view.x1 - view.x0 ) / geometry.plotWidthPx();
        host.setPointerCapture( event.pointerId );
        const move = ( e ) => {
          const shift = ( startX - e.clientX ) * perPixel;
          view.x0 = start.x0 + shift;
          view.x1 = start.x1 + shift;
          clamp();
          draw();
        };
        const up = () => {
          host.removeEventListener( "pointermove" , move );
          host.removeEventListener( "pointerup" , up );
        };
        host.addEventListener( "pointermove" , move );
        host.addEventListener( "pointerup" , up );
      } );
    }
    host.addEventListener( "pointermove" , ( event ) => {
      if ( !geometry ) return;
      const x = geometry.timeAt( event );
      let index = 0;
      let lo = 0;
      let hi = t.length - 1;
      while ( lo <= hi ) {
        const mid = ( lo + hi ) >> 1;
        if ( t[ mid ] < x ) lo = mid + 1; else hi = mid - 1;
      }
      index = Math.min( t.length - 1 , lo );
      geometry.cursor( t[ index ] );
      readout.textContent = Charts.number( t[ index ] ) + " s · " + spec.series.filter( ( s , i ) => !hidden.has( i ) ).map( ( s ) => s.label + " " + Charts.number( s.values[ index ] ) ).join( " · " );
    } );
    host.addEventListener( "pointerleave" , () => { if ( geometry ) geometry.cursor( null ); readout.textContent = " "; } );

    wrap.appendChild( host );
    wrap.appendChild( readout );
    const setShown = ( i , on ) => {
      if ( on ) hidden.delete( i ); else hidden.add( i );
      draw();
      listeners.forEach( ( fn ) => fn() );
    };
    if ( spec.series.length > 1 || spec.legend ) {
      const legend = this.legend( spec.series , this.palette( spec.light ) , hidden , ( i ) => setShown( i , hidden.has( i ) ) );
      listeners.push( legend.sync );
      const pal = this.palette( spec.light );
      ( spec.keys || [] ).forEach( ( k ) => {
        const swatch = Dom.el( "span" , { class: "swatch" } );
        // Like the areas it names: the same opacity and an edge in the colour.
        const tone = this.tone( k.color , pal );
        if ( k.dash ) {
          swatch.style.background = "repeating-linear-gradient(90deg, " + pal.text + " 0 4px, transparent 4px 7px)";
          swatch.style.height = "2px";
          swatch.style.opacity = "0.6";
        } else {
          swatch.style.background = "color-mix(in srgb, " + tone + " " + Math.round( ( k.opacity || this.AREA_OPACITY ) * 100 ) + "%, transparent)";
          swatch.style.boxShadow = "inset 0 0 0 1px " + tone;
        }
        legend.appendChild( Dom.el( "span" , { class: "chart-legend-item" , children: [ swatch , Dom.el( "span" , { text: k.label } ) ] } ) );
      } );
      wrap.appendChild( legend );
    }
    // Drawn once attached (it needs a width), and again when that changes.
    let lastWidth = 0;
    const observer = new ResizeObserver( () => {
      if ( Math.abs( host.clientWidth - lastWidth ) < 2 ) return;
      lastWidth = host.clientWidth;
      draw();
    } );
    observer.observe( host );
    requestAnimationFrame( () => { if ( !host.firstChild ) draw(); } );
    return {
      element: wrap,
      shown: ( i ) => !hidden.has( i ),
      setShown: setShown,
      onChange: ( fn ) => listeners.push( fn ),
      // svg( light , true ) keeps the time window shown on screen (zoom, pan,
      // a view button); without it the copy spans the whole time axis.
      svg: ( light , visible ) => this.drawLines( Object.assign( {} , spec , { light: light } ) , visible ? { x0: view.x0 , x1: view.x1 } : { x0: full[ 0 ] , x1: full[ 1 ] } , spec.width || 900 , this.palette( light ) , true ).svg,
    };
  },

  // With toggle(i), each item is a button that hides or shows its curve.
  legend( series , pal , hidden , toggle ) {
    const box = Dom.el( "div" , { class: "chart-legend small" } );
    const items = series.map( ( s , i ) => {
      const swatch = Dom.el( "span" , { class: "swatch" } );
      swatch.style.background = s.color || pal.series[ i % pal.series.length ];
      const children = [ swatch , Dom.el( "span" , { text: s.label } ) ];
      const item = toggle
        ? Dom.el( "button" , { class: "chart-legend-item chart-legend-toggle" , attrs: { type: "button" , title: I18n.get( "charts.toggle_curve" ) } , children: children } )
        : Dom.el( "span" , { class: "chart-legend-item" , children: children } );
      if ( toggle ) item.addEventListener( "click" , () => toggle( i ) );
      box.appendChild( item );
      return item;
    } );
    box.sync = () => items.forEach( ( item , i ) => {
      const off = !!hidden && hidden.has( i );
      item.classList.toggle( "off" , off );
      if ( toggle ) item.setAttribute( "aria-pressed" , off ? "false" : "true" );
    } );
    box.sync();
    return box;
  },

  // Default fill opacity of linePlot areas and of their legend keys.
  AREA_OPACITY: 0.55,

  // A { light, dark } colour pair in the palette being drawn.
  tone( color , pal ) {
    return color && typeof color === "object" ? color[ pal === this.LIGHT ? "light" : "dark" ] : color;
  },

  drawLines( spec , view , width , pal , exporting ) {
    const hidden = spec.hidden || new Set();
    const shown = ( i ) => i == null || !hidden.has( i );
    const notes = exporting ? ( spec.notes || [] ).filter( ( n ) => shown( n.series ) ) : [];
    const notesHeight = notes.length ? notes.length * 18 + 8 : 0;
    let height = ( spec.height || 260 ) + notesHeight;
    // The exported legend row: each curve, then each key, wrapping to more
    // rows when it runs past the chart's width.
    const legendItems = exporting && spec.colorKey !== false && ( spec.series.length - hidden.size > 1 || ( spec.keys || [] ).length )
      ? spec.series.map( ( s , i ) => ( { series: i , label: s.label } ) ).filter( ( item ) => shown( item.series ) ).concat( ( spec.keys || [] ).map( ( k ) => ( { key: k , label: k.label } ) ) )
      : [];
    let legendRows = 0;
    let lx = Infinity;
    legendItems.forEach( ( item ) => {
      item.width = 24 + item.label.length * 6.2;
      if ( lx + item.width - 24 > width - 16 ) { legendRows += 1; lx = 52; }
      item.x = lx;
      item.row = legendRows - 1;
      lx += item.width;
    } );
    // A legend that wraps adds its rows below, keeping the plot's own height.
    height += Math.max( 0 , legendRows - 1 ) * 20;
    const pad = { left: 52 , right: 16 , top: 14 , bottom: 34 + legendRows * 20 + notesHeight };
    const svg = this.svg( width , height , pal );
    if ( spec.title && exporting ) {
      pad.top = 30;
      this.text( svg , pad.left , 18 , spec.title , { "font-size": 13 , "font-weight": 600 , fill: pal.text } );
    }
    const pw = width - pad.left - pad.right;
    const ph = height - pad.top - pad.bottom;
    const t = spec.t;
    const color = ( i ) => spec.series[ i ].color || pal.series[ i % pal.series.length ];
    // spec.y, if given, fixes the value range ([ lo , hi ]), so charts
    // drawn side by side share one scale; otherwise it fits what is in view.
    let lo = spec.y ? Math.min( 0 , spec.y[ 0 ] ) : 0;
    let hi = spec.y ? Math.max( 0 , spec.y[ 1 ] ) : 0;
    if ( !spec.y ) spec.series.forEach( ( s , i ) => shown( i ) && s.values.forEach( ( v , k ) => {
      if ( t[ k ] < view.x0 || t[ k ] > view.x1 ) return;
      if ( v < lo ) lo = v;
      if ( v > hi ) hi = v;
    } ) );
    if ( hi - lo < 1e-9 ) hi = lo + 1;
    const margin = ( hi - lo ) * 0.08;
    lo -= lo < 0 ? margin : 0;
    // A labelled marker writes its label above its point: leave ~20 px of
    // room over the highest value so the clip does not cut it off.
    const labelled = ( spec.markers || [] ).some( ( m ) => m.label && shown( m.series ) && m.x >= view.x0 && m.x <= view.x1 );
    hi += labelled ? Math.max( margin , ( hi - lo ) * 20 / Math.max( 1 , ph - 20 ) ) : margin;
    const X = ( x ) => pad.left + ( ( x - view.x0 ) / ( view.x1 - view.x0 ) ) * pw;
    const Y = ( y ) => pad.top + ( 1 - ( y - lo ) / ( hi - lo ) ) * ph;
    const clipId = this.uid( "clip" );
    const defs = this.node( "defs" , {} , svg );
    this.node( "rect" , { x: pad.left , y: pad.top , width: pw , height: ph } , this.node( "clipPath" , { id: clipId } , defs ) );

    // Grid and axes.
    const ystep = this.niceStep( hi - lo , 5 );
    for ( let y = Math.ceil( lo / ystep ) * ystep; y <= hi + 1e-9; y += ystep ) {
      this.node( "line" , { x1: pad.left , x2: pad.left + pw , y1: Y( y ) , y2: Y( y ) , stroke: Math.abs( y ) < 1e-9 ? pal.axis : pal.grid , "stroke-width": 1 } , svg );
      this.text( svg , pad.left - 6 , Y( y ) + 4 , this.number( y ) , { "text-anchor": "end" , fill: pal.muted } );
    }
    const xstep = this.niceStep( view.x1 - view.x0 , Math.max( 3 , Math.round( pw / 90 ) ) );
    for ( let x = Math.ceil( view.x0 / xstep ) * xstep; x <= view.x1 + 1e-9; x += xstep ) {
      this.node( "line" , { x1: X( x ) , x2: X( x ) , y1: pad.top + ph , y2: pad.top + ph + 4 , stroke: pal.axis } , svg );
      this.text( svg , X( x ) , pad.top + ph + 16 , this.number( x ) , { "text-anchor": "middle" , fill: pal.muted } );
    }
    this.text( svg , pad.left + pw , pad.top + ph + 30 , spec.xLabel || I18n.get( "charts.seconds" ) , { "text-anchor": "end" , fill: pal.muted , "font-size": 10 } );

    const plot = this.node( "g" , { "clip-path": "url(#" + clipId + ")" } , svg );
    ( spec.bands || [] ).forEach( ( b ) => {
      if ( b.x1 < view.x0 || b.x0 > view.x1 || !shown( b.series ) ) return;
      this.node( "rect" , {
        x: X( b.x0 ) , y: pad.top , width: Math.max( 0.5 , X( b.x1 ) - X( b.x0 ) ) , height: ph ,
        fill: b.series == null ? pal.band : color( b.series ) , "fill-opacity": b.opacity || 0.12,
      } , plot );
    } );
    ( spec.vlines || [] ).forEach( ( v ) => {
      if ( v.x < view.x0 || v.x > view.x1 || !shown( v.series ) ) return;
      // series: a palette slot, so an export redraws it in the light palette.
      const vc = v.series != null ? pal.series[ v.series % pal.series.length ] : v.color;
      this.node( "line" , { x1: X( v.x ) , x2: X( v.x ) , y1: pad.top , y2: pad.top + ph , stroke: vc || pal.axis , "stroke-dasharray": v.dash || "4 3" , "stroke-width": 1 } , plot );
      const ly = v.bottom ? pad.top + ph - 5 - ( v.row || 0 ) * 13 : pad.top + 12 + ( v.row || 0 ) * 13;
      if ( v.label ) this.text( plot , X( v.x ) + 4 , ly , v.label , { fill: vc || pal.muted , "font-size": 10 ,
        stroke: pal.background , "stroke-width": 3 , "paint-order": "stroke" , "stroke-linejoin": "round" } );
    } );
    ( spec.areas || [] ).forEach( ( a ) => {
      if ( !shown( a.series ) ) return;
      const visible = [];
      t.forEach( ( x , k ) => { if ( x >= view.x0 - 1 && x <= view.x1 + 1 && a.values[ k ] !== 0 ) visible.push( k ); } );
      // One polygon per unbroken run of non-zero values, closed down to 0.
      let run = [];
      const flush = () => {
        if ( run.length > 1 ) {
          const pts = run.map( ( k ) => X( t[ k ] ).toFixed( 1 ) + "," + Y( a.values[ k ] ).toFixed( 1 ) );
          pts.push( X( t[ run[ run.length - 1 ] ] ).toFixed( 1 ) + "," + Y( 0 ).toFixed( 1 ) , X( t[ run[ 0 ] ] ).toFixed( 1 ) + "," + Y( 0 ).toFixed( 1 ) );
          // An opaque underlay hides any band beneath, so the fill shows the
          // same colour as its legend key; an edge keeps a thin one visible.
          const tone = this.tone( a.color , pal );
          this.node( "polygon" , { points: pts.join( " " ) , fill: pal.background } , plot );
          this.node( "polygon" , { points: pts.join( " " ) , fill: tone , "fill-opacity": a.opacity || this.AREA_OPACITY , stroke: tone , "stroke-width": 1 , "stroke-linejoin": "round" } , plot );
        }
        run = [];
      };
      visible.forEach( ( k , n ) => { if ( n && k !== visible[ n - 1 ] + 1 ) flush(); run.push( k ); } );
      flush();
    } );
    ( spec.ghosts || [] ).forEach( ( g ) => {
      if ( !shown( g.series ) ) return;
      const points = [];
      t.forEach( ( x , k ) => { if ( x >= view.x0 - 1 && x <= view.x1 + 1 ) points.push( X( x ).toFixed( 1 ) + "," + Y( g.values[ k ] ).toFixed( 1 ) ); } );
      this.node( "polyline" , { points: points.join( " " ) , fill: "none" , stroke: color( g.series ) , "stroke-width": 1.2 , "stroke-dasharray": "4 3" , "stroke-opacity": 0.55 , "stroke-linejoin": "round" } , plot );
    } );
    spec.series.forEach( ( s , i ) => {
      if ( !shown( i ) ) return;
      // At most ~2 points per pixel: a long run stays light to draw.
      const visible = [];
      t.forEach( ( x , k ) => { if ( x >= view.x0 - 1 && x <= view.x1 + 1 ) visible.push( k ); } );
      const stride = Math.max( 1 , Math.floor( visible.length / ( pw * 2 ) ) );
      const points = [];
      for ( let j = 0; j < visible.length; j += stride ) points.push( X( t[ visible[ j ] ] ).toFixed( 1 ) + "," + Y( s.values[ visible[ j ] ] ).toFixed( 1 ) );
      this.node( "polyline" , { points: points.join( " " ) , fill: "none" , stroke: color( i ) , "stroke-width": s.width || 1.8 , "stroke-dasharray": s.dash || null , "stroke-linejoin": "round" } , plot );
    } );
    ( spec.markers || [] ).forEach( ( m ) => {
      if ( m.x < view.x0 || m.x > view.x1 || !shown( m.series ) ) return;
      const c = m.series == null ? pal.text : color( m.series );
      this.node( "line" , { x1: X( m.x ) , x2: X( m.x ) , y1: Y( m.y ) , y2: Y( 0 ) , stroke: c , "stroke-dasharray": "2 2" } , plot );
      this.node( "circle" , { cx: X( m.x ) , cy: Y( m.y ) , r: 3.5 , fill: c } , plot );
      if ( m.label ) this.text( plot , X( m.x ) + 5 , Y( m.y ) - 6 , m.label , { fill: c , "font-size": 10 ,
        stroke: pal.background , "stroke-width": 3 , "paint-order": "stroke" , "stroke-linejoin": "round" } );
    } );
    legendItems.forEach( ( item ) => {
      const x = item.x;
      const y = height - notesHeight - ( legendRows - 1 - item.row ) * 20;
      if ( item.key ) {
        // Drawn like the areas it names: same opacity, same edge.
        const k = item.key;
        const tone = this.tone( k.color , pal );
        if ( k.dash ) {
          this.node( "line" , { x1: x , x2: x + 10 , y1: y - 11 , y2: y - 11 , stroke: pal.text , "stroke-width": 1.2 , "stroke-dasharray": "4 3" , "stroke-opacity": 0.6 } , svg );
        } else {
          this.node( "rect" , { x: x + 0.5 , y: y - 15.5 , width: 9 , height: 9 , rx: 2 , fill: tone , "fill-opacity": k.opacity || this.AREA_OPACITY , stroke: tone , "stroke-width": 1 } , svg );
        }
      } else {
        this.node( "rect" , { x: x , y: y - 16 , width: 10 , height: 10 , rx: 2 , fill: color( item.series ) } , svg );
      }
      this.text( svg , x + 14 , y - 7 , item.label , { fill: pal.text } );
    } );
    if ( notes.length ) {
      notes.forEach( ( n , row ) => {
        const y = height - notesHeight + 8 + ( row + 1 ) * 18 - 6;
        let x = pad.left;
        if ( n.series != null ) {
          this.node( "rect" , { x: x , y: y - 9 , width: 10 , height: 10 , rx: 2 , fill: color( n.series ) } , svg );
          x += 14;
        }
        this.text( svg , x , y , n.text , { fill: pal.text , "font-size": 10.5 } );
      } );
    }
    const cursor = this.node( "line" , { y1: pad.top , y2: pad.top + ph , stroke: pal.text , "stroke-opacity": 0.35 , visibility: "hidden" } , svg );
    return {
      svg: svg,
      geometry: {
        plotWidthPx: () => {
          const box = svg.getBoundingClientRect();
          return ( pw / width ) * ( box.width || width );
        },
        timeAt: ( event ) => {
          const box = svg.getBoundingClientRect();
          const px = ( ( event.clientX - box.left ) / ( box.width || width ) ) * width;
          return view.x0 + ( ( px - pad.left ) / pw ) * ( view.x1 - view.x0 );
        },
        cursor: ( x ) => {
          if ( x == null || x < view.x0 || x > view.x1 ) { cursor.setAttribute( "visibility" , "hidden" ); return; }
          cursor.setAttribute( "x1" , X( x ) );
          cursor.setAttribute( "x2" , X( x ) );
          cursor.setAttribute( "visibility" , "visible" );
        },
      },
    };
  },

  // -- bar chart ------------------------------------------------------------
  //
  // spec: { bars[{ label, value, sub? }], height, yLabel, format(v), color, light, title }
  bars( spec , width ) {
    const pal = this.palette( spec.light );
    const w = width || 640;
    const height = spec.height || 200;
    const pad = { left: 48 , right: 12 , top: spec.title ? 30 : 12 , bottom: 40 };
    const svg = this.svg( w , height , pal );
    if ( spec.title ) this.text( svg , pad.left , 18 , spec.title , { "font-size": 13 , "font-weight": 600 , fill: pal.text } );
    const pw = w - pad.left - pad.right;
    const ph = height - pad.top - pad.bottom;
    const max = Math.max( 1e-9 , ...spec.bars.map( ( b ) => b.value ) );
    const ystep = this.niceStep( max , 4 );
    const top = Math.ceil( max / ystep ) * ystep;
    const Y = ( v ) => pad.top + ( 1 - v / top ) * ph;
    for ( let y = 0; y <= top + 1e-9; y += ystep ) {
      this.node( "line" , { x1: pad.left , x2: pad.left + pw , y1: Y( y ) , y2: Y( y ) , stroke: y === 0 ? pal.axis : pal.grid } , svg );
      this.text( svg , pad.left - 6 , Y( y ) + 4 , ( spec.format || this.number )( y ) , { "text-anchor": "end" , fill: pal.muted } );
    }
    const slot = pw / Math.max( 1 , spec.bars.length );
    const bw = Math.max( 2 , Math.min( 48 , slot * 0.7 ) );
    const every = Math.max( 1 , Math.ceil( spec.bars.length / Math.max( 1 , Math.floor( pw / 44 ) ) ) );
    spec.bars.forEach( ( b , i ) => {
      const cx = pad.left + slot * ( i + 0.5 );
      const rect = this.node( "rect" , { x: cx - bw / 2 , y: Y( b.value ) , width: bw , height: Math.max( 0 , Y( 0 ) - Y( b.value ) ) , rx: 2 , fill: spec.color || pal.series[ 0 ] } , svg );
      this.node( "title" , {} , rect ).textContent = b.label + ": " + ( spec.format || this.number )( b.value );
      if ( i % every === 0 ) this.text( svg , cx , pad.top + ph + 15 , b.label , { "text-anchor": "middle" , fill: pal.muted , "font-size": 10 } );
    } );
    if ( spec.xLabel ) this.text( svg , pad.left + pw , height - 6 , spec.xLabel , { "text-anchor": "end" , fill: pal.muted , "font-size": 10 } );
    if ( spec.yLabel ) this.text( svg , pad.left , pad.top - 2 , spec.yLabel , { fill: pal.muted , "font-size": 10 } );
    return svg;
  },

  // -- export ---------------------------------------------------------------

  // An id for a clip path or pattern inside a drawing. On a page it must
  // differ from every other drawing's, so it is random; serialize() numbers
  // them in order, so the same drawing always gives the same file (and the
  // same hash: syncOne then sends only figures that changed).
  uid( prefix ) {
    return "uid-" + prefix + "-" + Math.random().toString( 36 ).slice( 2 , 10 );
  },

  serialize( svg ) {
    const ids = new Map();
    const text = new XMLSerializer().serializeToString( svg ).replace( /uid-([a-z]+)-[a-z0-9]+/g , ( whole , prefix ) => {
      if ( !ids.has( whole ) ) ids.set( whole , prefix + ( ids.size + 1 ) );
      return ids.get( whole );
    } );
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + text;
  },

  // An SVG drawn onto a canvas at scale x its size, as a PNG Blob. The SVG
  // goes in as a data: URL, which the CSP allows (img-src 'self' data:).
  png( svg , scale ) {
    const k = scale || 3;
    const w = Number( svg.getAttribute( "width" ) );
    const h = Number( svg.getAttribute( "height" ) );
    return new Promise( ( resolve , reject ) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement( "canvas" );
        canvas.width = Math.round( w * k );
        canvas.height = Math.round( h * k );
        const ctx = canvas.getContext( "2d" );
        ctx.scale( k , k );
        ctx.drawImage( img , 0 , 0 , w , h );
        canvas.toBlob( ( blob ) => ( blob ? resolve( blob ) : reject( new Error( "png" ) ) ) , "image/png" );
      };
      img.onerror = () => reject( new Error( "png" ) );
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent( this.serialize( svg ) );
    } );
  },

  slug( text ) {
    return String( text || "figure" ).toLowerCase().replace( /[^a-z0-9]+/g , "-" ).replace( /^-+|-+$/g , "" ).slice( 0 , 60 ) || "figure";
  },

  // Download buttons for a figure. make(light) returns a fresh <svg>; the
  // download is always drawn in the light palette, whatever the page shows.
  // With address(file), the buttons are links to the server's copy of the
  // figure (app/routes/figures.py): a click still downloads what is drawn
  // here, but the browser's own menu on them gives the real address (Open
  // link in new tab, Copy link address), which shows the figure in the tab.
  downloads( make , filename , address ) {
    const name = this.slug( filename );
    const svg = () => Ui.download( name + ".svg" , new Blob( [ this.serialize( make( true ) ) ] , { type: "image/svg+xml" } ) );
    const png = async () => {
      try {
        Ui.download( name + ".png" , await this.png( make( true ) ) );
      } catch ( error ) {
        Dom.toast( I18n.get( "charts.png_failed" ) , "error" );
      }
    };
    const item = ( text , icon , file , save ) => {
      const href = address ? address( file ) : "";
      if ( !href ) return Ui.button( text , icon , save , { small: true } );
      const link = Dom.el( "a" , { class: "btn btn-outline-secondary btn-sm" , attrs: { href: href , download: file } } );
      link.appendChild( Dom.el( "i" , { class: "bi bi-" + icon , attrs: { "aria-hidden": "true" } } ) );
      link.appendChild( Dom.el( "span" , { class: "ms-1" , text: text } ) );
      // Before the browser opens or copies the address (middle click, the
      // context menu), this drawing is sent again, whatever this page thinks
      // the server holds: another tab may have replaced it.
      const push = () => this.push( name , () => make( true ) );
      link.addEventListener( "pointerdown" , push );
      link.addEventListener( "contextmenu" , push );
      // A plain click downloads this drawing; a modified or middle click,
      // and the context menu, are the browser's own.
      link.addEventListener( "click" , ( event ) => {
        if ( event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ) return;
        event.preventDefault();
        save();
      } );
      return link;
    };
    return Dom.el( "div" , { class: "row-actions chart-downloads" , children: [
      item( I18n.get( "charts.download_svg" ) , "filetype-svg" , name + ".svg" , svg ),
      item( I18n.get( "charts.download_png" ) , "file-image" , name + ".png" , png ),
    ] } );
  },

  // A static figure (an <svg> built by make(light, width)) with its
  // downloads. On screen it is drawn at the width there is; the download at
  // the figure's own width. The light copy is sent to the server whenever it
  // changes, so the download buttons' addresses stay current.
  // With options.fit, the figure has one fixed size: the screen shows that
  // same drawing scaled to the width there is, so it is never redrawn.
  figure( make , filename , options ) {
    const fit = Boolean( options && options.fit );
    const host = Dom.el( "div" , { class: "chart-host chart-figure" + ( fit ? " chart-figure-fit" : "" ) } );
    let lastWidth = 0;
    const draw = () => {
      lastWidth = host.clientWidth;
      host.replaceChildren( fit ? make( false ) : make( false , lastWidth || undefined ) );
    };
    // A width of 0 is a screen going away, maybe with its document.
    if ( !fit ) new ResizeObserver( () => { if ( host.clientWidth > 0 && Math.abs( host.clientWidth - lastWidth ) >= 2 ) draw(); } ).observe( host );
    draw();
    this.share( filename , ( ) => make( true ) );
    return Dom.el( "div" , { class: "chart" , children: [ host , this.downloads( ( light ) => make( light ) , filename , ( file ) => this.figureAddress( file ) ) ] } );
  },

  // Send the light drawing make() returns to the server as the figure
  // called filename, if it changed: what its download links' addresses show.
  share( filename , make ) {
    if ( !this.canSync() ) return;
    try {
      const svg = make();
      this.syncOne( this.slug( filename ) , svg , this.serialize( svg ) );
    } catch ( error ) {
      console.error( error );
    }
  },

  // Send this drawing now, even if the server is thought to hold it already.
  // Repeats within a second are one send.
  pushedAt: {},
  push( name , make ) {
    if ( !this.canSync() ) return;
    const now = Date.now();
    if ( now - ( this.pushedAt[ name ] || 0 ) < 1000 ) return;
    this.pushedAt[ name ] = now;
    try {
      const svg = make();
      this.syncOne( name , svg , this.serialize( svg ) , true );
    } catch ( error ) {
      console.error( error );
    }
  },

  // -- the server's copy of each figure ------------------------------------
  // The editor sends a figure whenever the one it draws differs from what
  // the server holds; a share link only reads. Hashes are the SVG's sha256,
  // as the server works them out.

  // Where the open experiment's figure file is served, or "" with none open.
  figureAddress( file ) {
    if ( typeof Doc === "undefined" || !Doc.id ) return "";
    if ( Doc.shareCredential ) return "/s/" + encodeURIComponent( Doc.shareCredential ) + "/figures/" + file;
    return Api.experimentPath( Doc.id ) + "/figures/" + file;
  },

  canSync() {
    return typeof Doc !== "undefined" && Boolean( Doc.id ) && !Doc.shareCredential && !Doc.readOnly && !Ui.viewOnly();
  },

  syncState: null,

  // What the server holds for the open experiment, fetched once per experiment.
  syncFor() {
    if ( !this.syncState || this.syncState.id !== Doc.id ) {
      const id = Doc.id;
      this.syncState = { id: id , hashes: Api.figureHashes( id ).then( ( row ) => row.hashes ).catch( () => ( {} ) ) , waiting: [] , timer: 0 , sending: Promise.resolve() };
    }
    return this.syncState;
  },

  async sha256( text ) {
    if ( !window.crypto || !window.crypto.subtle ) return "";
    const digest = await window.crypto.subtle.digest( "SHA-256" , new TextEncoder().encode( text ) );
    return Array.from( new Uint8Array( digest ) , ( b ) => b.toString( 16 ).padStart( 2 , "0" ) ).join( "" );
  },

  // Resolves to the server copy's hash once it matches this drawing, or ""
  // when it could not be sent.
  // With now, it is sent at once whatever the server is thought to hold.
  async syncOne( name , svg , text , now ) {
    const state = this.syncFor();
    const [ hashes , hash ] = await Promise.all( [ state.hashes , this.sha256( text ) ] );
    if ( !now && hash && hashes[ name ] === hash ) return hash;
    return new Promise( ( resolve ) => {
      state.waiting = state.waiting.filter( ( w ) => w.name !== name || ( w.resolve( "" ) , false ) );
      state.waiting.push( { name: name , svg: svg , text: text , resolve: resolve } );
      window.clearTimeout( state.timer );
      state.timer = window.setTimeout( () => this.syncSend( state ) , now ? 0 : 300 );
    } );
  },

  SYNC_BATCH: 6,

  syncSend( state ) {
    const batch = state.waiting;
    state.waiting = [];
    state.sending = state.sending.then( async () => {
      const hashes = await state.hashes;
      for ( let i = 0 ; i < batch.length ; i += this.SYNC_BATCH ) {
        const part = batch.slice( i , i + this.SYNC_BATCH );
        try {
          const figures = [];
          for ( const w of part ) {
            const png = await this.png( w.svg , 2 ).then( ( blob ) => this.base64( blob ) ).catch( () => null );
            figures.push( { name: w.name , svg: w.text , png: png } );
          }
          const saved = ( await Api.saveFigures( state.id , figures ) ).hashes;
          Object.assign( hashes , saved );
          part.forEach( ( w ) => w.resolve( saved[ w.name ] || "" ) );
        } catch ( error ) {
          part.forEach( ( w ) => w.resolve( "" ) );
        }
      }
    } );
  },

  base64( blob ) {
    return new Promise( ( resolve , reject ) => {
      const reader = new FileReader();
      reader.onload = () => resolve( String( reader.result ).replace( /^data:[^,]*,/ , "" ) );
      reader.onerror = reject;
      reader.readAsDataURL( blob );
    } );
  },

  // After the design changes (or opens), every design figure is drawn and
  // sent if it changed, so a link to one on a screen nobody has open still
  // shows the design as it is.
  syncAll() {
    if ( !this.canSync() || !Doc.doc ) return;
    const doc = Doc.doc;
    Promise.resolve( Figures.load( doc ) ).then( () => {
      if ( doc !== Doc.doc ) return;
      const list = Figures.all( doc );
      list.push( { name: "hrf" , make: ( light ) => HrfView.plot( doc.hrf ).svg( light ) } );
      if ( typeof FigureBuilder !== "undefined" ) list.push( ...FigureBuilder.all( doc ) );
      list.forEach( ( f ) => {
        try {
          const svg = f.make( true );
          this.syncOne( this.slug( f.name ) , svg , this.serialize( svg ) );
        } catch ( error ) {
          console.error( error );
        }
      } );
    } ).catch( ( error ) => console.error( error ) );
  },

  syncTimer: 0,

  watch() {
    if ( typeof Doc === "undefined" ) return;
    Doc.on( ( reason ) => {
      // Another page changed the design, and may have sent figures too: ask
      // the server again what it holds rather than trust what was sent here.
      if ( reason === "remote" || reason === "open" ) this.syncState = null;
      window.clearTimeout( this.syncTimer );
      this.syncTimer = window.setTimeout( () => this.syncAll() , 2000 );
    } );
  },
};

window.addEventListener( "DOMContentLoaded" , () => Charts.watch() );
