// Figures of a design for papers and slides: the whole study, a trial, a run
// (zooming from the run to one block to one trial), a session. Each is a plain
// <svg> built from the document and Timing alone, drawn in the light palette
// for export or the page's palette on screen (Charts.palette), at the width
// given (the export's WIDTH by default). Everything is to scale at mean
// durations; jittered parts are hatched.
//
// A trial figure shows each phase's screen as the first item draws it. Its
// pictures are embedded, as small copies, so the figure stands alone wherever
// it is saved. Those copies load in the background: load() waits for them, and
// a figure drawn sooner shows a labelled box and is redrawn when they arrive.
const Figures = {
  WIDTH: 820,
  MIN_WIDTH: 560,
  THUMB_HEIGHT: 320,
  pictures: {},   // sha -> a small copy as a data URL, "" if it could not be read
  loading: null,

  // What the trial figures show: the first item's resolved layers, per phase.
  screens( doc , tt ) {
    const list = doc.lists.find( ( l ) => l.id === tt.list ) || null;
    const item = Compile.itemsFor( tt , list )[ 0 ] || null;
    return tt.phases.map( ( phase ) => Compile.resolveLayers( doc , phase.layers , item , list ) );
  },

  picturesNeeded( doc ) {
    const found = new Set();
    doc.trial_types.forEach( ( tt ) => this.screens( doc , tt ).forEach( ( layers ) => layers.forEach( ( layer ) => {
      if ( layer.kind === "image" ) found.add( layer.media );
    } ) ) );
    return Array.from( found );
  },

  async smallCopy( sha ) {
    try {
      const response = await fetch( Doc.mediaUrl( sha ) , { credentials: "same-origin" } );
      const bitmap = await createImageBitmap( await response.blob() );
      const k = Math.min( 1 , this.THUMB_HEIGHT / bitmap.height );
      const canvas = document.createElement( "canvas" );
      canvas.width = Math.max( 1 , Math.round( bitmap.width * k ) );
      canvas.height = Math.max( 1 , Math.round( bitmap.height * k ) );
      canvas.getContext( "2d" ).drawImage( bitmap , 0 , 0 , canvas.width , canvas.height );
      return canvas.toDataURL( "image/png" );
    } catch ( error ) {
      return "";
    }
  },

  // Resolves once every picture the trial figures need is ready to embed.
  load( doc ) {
    if ( this.loading ) return this.loading;
    const missing = this.picturesNeeded( doc ).filter( ( sha ) => this.pictures[ sha ] === undefined );
    if ( !missing.length ) return Promise.resolve( false );
    this.loading = Promise.all( missing.map( async ( sha ) => { this.pictures[ sha ] = await this.smallCopy( sha ); } ) ).then( () => {
      this.loading = null;
      return true;
    } );
    return this.loading;
  },

  // The screen a layer list makes, in a box x, y, w, h: the same geometry as
  // display.js, in plain SVG so it survives being saved.
  screen( svg , pal , doc , x , y , w , h , layers ) {
    const clip = Charts.uid( "screen" );
    const path = Charts.node( "clipPath" , { id: clip } , Charts.node( "defs" , {} , svg ) );
    Charts.node( "rect" , { x: x , y: y , width: w , height: h , rx: 3 } , path );
    Charts.node( "rect" , { x: x , y: y , width: w , height: h , rx: 3 , fill: doc.display.background } , svg );
    const inside = Charts.node( "g" , { "clip-path": "url(#" + clip + ")" } , svg );
    const X = ( px ) => x + w / 2 + px * h;
    const Y = ( py ) => y + h / 2 - py * h;
    layers.forEach( ( layer ) => {
      if ( layer.kind === "text" ) this.screenText( inside , doc , layer , X , Y , h );
      else if ( layer.kind === "image" ) this.screenPicture( inside , pal , doc , layer , X , Y , h );
      else this.screenShape( inside , layer , X , Y , h );
    } );
    Charts.node( "rect" , { x: x , y: y , width: w , height: h , rx: 3 , fill: "none" , stroke: pal.axis } , svg );
  },

  // The mark of a screen that plays a sound, 14 by 12, on its own dark plate
  // so it shows on any background.
  speaker( svg , x , y ) {
    Charts.node( "rect" , { x: x - 2 , y: y - 1 , width: 18 , height: 14 , rx: 2 , fill: "#000000" , "fill-opacity": 0.6 } , svg );
    Charts.node( "path" , { d: "M" + x + " " + ( y + 4 ) + "h3l4 -3v10l-4 -3h-3z" , fill: "#ffffff" } , svg );
    Charts.node( "path" , { d: "M" + ( x + 9 ) + " " + ( y + 3.5 ) + "q2 2.5 0 5M" + ( x + 11 ) + " " + ( y + 1.5 ) + "q4 4.5 0 9" , fill: "none" , stroke: "#ffffff" , "stroke-width": 1.2 } , svg );
  },

  screenText( parent , doc , layer , X , Y , h ) {
    const size = layer.height * h;
    const perLine = Math.max( 1 , Math.floor( ( layer.wrap || 1.2 ) / ( layer.height * 0.5 ) ) );
    const lines = [];
    layer.text.split( "\n" ).forEach( ( paragraph ) => {
      let line = "";
      paragraph.split( " " ).forEach( ( word ) => {
        if ( line && ( line + " " + word ).length > perLine ) {
          lines.push( line );
          line = word;
        } else {
          line = line ? line + " " + word : word;
        }
      } );
      lines.push( line );
    } );
    const top = Y( layer.pos[ 1 ] ) - ( ( lines.length - 1 ) * size * 1.2 ) / 2 + size * 0.35;
    lines.forEach( ( line , index ) => Charts.text( parent , X( layer.pos[ 0 ] ) , top + index * size * 1.2 , line , {
      "text-anchor": "middle" , fill: layer.color , "font-size": size , "font-weight": layer.bold ? 700 : 400 , "font-family": doc.display.font,
    } ) );
  },

  screenPicture( parent , pal , doc , layer , X , Y , h ) {
    const entry = doc.media.find( ( m ) => m.id === layer.media );
    const height = layer.height * h;
    const width = layer.width ? layer.width * h : height * ( entry ? entry.w / entry.h : 1 );
    const left = X( layer.pos[ 0 ] ) - width / 2;
    const top = Y( layer.pos[ 1 ] ) - height / 2;
    const data = this.pictures[ layer.media ];
    if ( data ) {
      Charts.node( "image" , { href: data , x: left , y: top , width: width , height: height , preserveAspectRatio: "none" } , parent );
      return;
    }
    Charts.node( "rect" , { x: left , y: top , width: width , height: height , fill: pal.axis , "fill-opacity": 0.4 } , parent );
    Charts.text( parent , left + width / 2 , top + height / 2 + 3 , ( entry ? entry.name : "" ).slice( 0 , 16 ) , { "text-anchor": "middle" , fill: "#ffffff" , "font-size": 8 } );
  },

  screenShape( parent , layer , X , Y , h ) {
    const size = layer.size * h;
    const cx = X( layer.pos[ 0 ] );
    const cy = Y( layer.pos[ 1 ] );
    const paint = { fill: layer.fill === false ? "none" : layer.color , stroke: layer.color , "stroke-width": 1 };
    if ( layer.ori ) paint.transform = "rotate(" + layer.ori + " " + cx + " " + cy + ")";
    if ( layer.shape === "circle" ) Charts.node( "circle" , Object.assign( { cx: cx , cy: cy , r: size / 2 } , paint ) , parent );
    else if ( layer.shape === "square" ) Charts.node( "rect" , Object.assign( { x: cx - size / 2 , y: cy - size / 2 , width: size , height: size } , paint ) , parent );
    else Charts.node( "polygon" , Object.assign( { points: Display.points( layer ).map( ( p ) => ( cx + p[ 0 ] * size ).toFixed( 2 ) + "," + ( cy + p[ 1 ] * size ).toFixed( 2 ) ).join( " " ) } , paint ) , parent );
  },

  // Diagonal stripes, white by default; a colour for stripes that must show
  // on a pale part.
  hatch( svg , pal , color ) {
    const defs = Charts.node( "defs" , {} , svg );
    const id = Charts.uid( "hatch" );
    const pattern = Charts.node( "pattern" , { id: id , width: 6 , height: 6 , patternUnits: "userSpaceOnUse" , patternTransform: "rotate(45)" } , defs );
    Charts.node( "line" , { x1: 0 , y1: 0 , x2: 0 , y2: 6 , stroke: color || pal.background , "stroke-width": color ? 1.5 : 2 , "stroke-opacity": color ? 0.6 : 0.45 } , pattern );
    return "url(#" + id + ")";
  },

  // A row of parts to scale between x and x + w. Labels go inside a part
  // only when they fit.
  strip( svg , pal , hatch , x , y , w , h , parts ) {
    const total = parts.reduce( ( s , p ) => s + p.seconds , 0 ) || 1;
    let cursor = x;
    const placed = [];
    parts.forEach( ( p ) => {
      const pw = ( p.seconds / total ) * w;
      const fill = p.color || pal.axis;
      const rect = Charts.node( "rect" , { x: cursor , y: y , width: Math.max( 0.5 , pw - 1 ) , height: h , rx: 2 , fill: fill , "fill-opacity": p.muted ? 0.35 : 0.9 } , svg );
      Charts.node( "title" , {} , rect ).textContent = p.label + ": " + Timing.clock( p.seconds );
      if ( p.hatched ) Charts.node( "rect" , { x: cursor , y: y , width: Math.max( 0.5 , pw - 1 ) , height: h , rx: 2 , fill: p.pattern || hatch } , svg );
      const label = p.short || p.label;
      if ( label && pw > label.length * 6.4 + 8 ) {
        Charts.text( svg , cursor + pw / 2 , y + h / 2 + ( p.sub && h >= 30 ? -2 : 4 ) , label , { "text-anchor": "middle" , fill: p.muted ? pal.text : "#ffffff" , "font-size": 11 , "font-weight": 600 } );
        if ( p.sub && h >= 30 && pw > p.sub.length * 5.6 + 8 ) Charts.text( svg , cursor + pw / 2 , y + h / 2 + 12 , p.sub , { "text-anchor": "middle" , fill: p.muted ? pal.muted : "#ffffff" , "font-size": 9.5 } );
      }
      placed.push( { x0: cursor , x1: cursor + pw , part: p } );
      cursor += pw;
    } );
    return placed;
  },

  ruler( svg , pal , x , y , w , total , label ) {
    Charts.node( "line" , { x1: x , x2: x + w , y1: y , y2: y , stroke: pal.axis } , svg );
    const step = Charts.niceStep( total , Math.max( 3 , Math.round( w / 90 ) ) );
    for ( let t = 0; t <= total + 1e-9; t += step ) {
      const px = x + ( t / total ) * w;
      Charts.node( "line" , { x1: px , x2: px , y1: y , y2: y + 4 , stroke: pal.axis } , svg );
      Charts.text( svg , px , y + 15 , total >= 120 ? Timing.clock( t ) : Charts.number( t ) , { "text-anchor": "middle" , fill: pal.muted , "font-size": 10 } );
    }
    if ( label ) Charts.text( svg , x + w , y + 28 , label , { "text-anchor": "end" , fill: pal.muted , "font-size": 10 } );
  },

  title( svg , pal , text , sub ) {
    Charts.text( svg , 16 , 22 , text , { "font-size": 14 , "font-weight": 600 , fill: pal.heading || pal.text } );
    if ( sub ) Charts.text( svg , 16 , 38 , sub , { "font-size": 11 , fill: pal.muted } );
  },

  // Zoom connector: the span x0..x1 of the row above opens out to the full
  // width of the row below.
  connector( svg , pal , x0 , x1 , yTop , left , right , yBottom ) {
    Charts.node( "polygon" , {
      points: [ x0 + "," + yTop , x1 + "," + yTop , right + "," + yBottom , left + "," + yBottom ].join( " " ) ,
      fill: pal.band , "fill-opacity": 0.08 , stroke: pal.band , "stroke-opacity": 0.35 , "stroke-dasharray": "3 3",
    } , svg );
  },

  phaseParts( doc , tt , tr , color ) {
    return tt.phases.map( ( phase ) => {
      const span = Timing.span( phase.duration , tr || doc.scanner.tr );
      return {
        label: phase.name || "–" , seconds: Math.max( span.mean , 0.05 ) , color: color || tt.color ,
        hatched: phase.duration.kind !== "fixed" , sub: Timing.describe( span ).split( " · " )[ 0 ] , phase: phase , span: span ,
      };
    } );
  },

  // -- a trial ---------------------------------------------------------------

  // Each phase's screen and length across the top, the cumulative mean onset
  // of each on a line below, and then the same phases to scale.
  trial( doc , tt , light , size ) {
    const pal = Charts.palette( light );
    const w = Math.max( this.MIN_WIDTH , Math.round( size || this.WIDTH ) );
    const parts = this.phaseParts( doc , tt );
    const slot = ( w - 32 ) / Math.max( 1 , parts.length );
    const screenWidth = Math.min( 150 , slot - 12 );
    const screenHeight = screenWidth / doc.display.aspect;
    const labels = 52 + screenHeight + 16;
    const axis = labels + 46;
    const bar = axis + 38;
    // With modelled phases, the strip shares its time scale with their
    // predicted responses drawn underneath, out to where the last one settles.
    const response = tt.phases.some( ( phase ) => phase.modelled ) ? Efficiency.trial( doc , tt ) : null;
    const total = parts.reduce( ( s , p ) => s + p.seconds , 0 );
    const view = response ? Math.max( total , ...response.traces.map( ( x ) => x.window.end ) ) * 1.06 : total;
    const panel = bar + 62 + 34;
    const rows = panel + this.HRF_HEIGHT + 26;
    const h = response ? rows + 18 * ( response.traces.length + 1 ) + 6 : bar + 40 + 62;
    const svg = Charts.svg( w , h , pal );
    const hatch = this.hatch( svg , pal );
    const span = Timing.trial( doc , tt );
    this.title( svg , pal , tt.name || I18n.get( "trials.unnamed" ) , I18n.get( response ? "figures.trial_sub_hrf" : "figures.trial_sub" ).replace( "{span}" , Timing.describe( span ) ) );

    const screens = this.screens( doc , tt );
    const fit = ( text , size ) => String( text ).slice( 0 , Math.max( 4 , Math.floor( slot / size ) ) );
    let onset = 0;
    const onsets = [ 0 ];
    parts.forEach( ( part , index ) => {
      const cx = 16 + slot * ( index + 0.5 );
      this.screen( svg , pal , doc , cx - screenWidth / 2 , 52 , screenWidth , screenHeight , screens[ index ] );
      if ( part.phase.layers.some( ( layer ) => layer.kind === "sound" ) ) this.speaker( svg , cx + screenWidth / 2 - 18 , 52 + screenHeight - 16 );
      Charts.text( svg , cx , labels , fit( part.label , 6.2 ) , { "text-anchor": "middle" , fill: pal.text , "font-size": 11 , "font-weight": 600 } );
      Charts.text( svg , cx , labels + 13 , part.sub , { "text-anchor": "middle" , fill: pal.series[ 0 ] , "font-size": 10.5 } );
      const d = part.phase.duration;
      if ( d.kind !== "fixed" ) {
        const note = I18n.get( "figures.jitter_note" ).replace( "{kind}" , I18n.get( "settings.jitter_mode_" + d.kind ) ).replace( "{mean}" , Charts.number( Math.round( part.span.mean * 100 ) / 100 ) );
        Charts.text( svg , cx , labels + 25 , fit( note , 4.9 ) , { "text-anchor": "middle" , fill: pal.muted , "font-size": 9.5 } );
      }
      onset += part.span.mean;
      onsets.push( onset );
    } );

    Charts.node( "line" , { x1: 16 , x2: w - 16 , y1: axis , y2: axis , stroke: pal.text , "stroke-width": 1.5 } , svg );
    onsets.forEach( ( t , index ) => {
      const x = 16 + slot * index;
      Charts.node( "line" , { x1: x , x2: x , y1: axis - 11 , y2: axis , stroke: pal.series[ 0 ] , "stroke-width": 1.5 } , svg );
      Charts.node( "polygon" , { points: ( x - 3 ) + "," + ( axis - 10 ) + " " + ( x + 3 ) + "," + ( axis - 10 ) + " " + x + "," + ( axis - 15 ) , fill: pal.series[ 0 ] } , svg );
      const anchor = index === 0 ? "start" : index === onsets.length - 1 ? "end" : "middle";
      Charts.text( svg , x , axis + 14 , I18n.get( "figures.onset" ).replace( "{t}" , Charts.number( Math.round( t * 100 ) / 100 ) ) , { "text-anchor": anchor , fill: pal.text , "font-size": 10 } );
    } );

    const full = w - 32;
    const X = ( t ) => 16 + ( t / ( view || 1 ) ) * full;
    const placed = this.strip( svg , pal , hatch , 16 , bar , X( total ) - 16 , 40 , parts );
    placed.forEach( ( p ) => {
      Charts.node( "line" , { x1: p.x0 , x2: p.x0 , y1: bar - 5 , y2: bar + 44 , stroke: pal.axis , "stroke-width": 0.8 } , svg );
      if ( p.part.phase.modelled ) Charts.text( svg , p.x0 + 3 , bar + 56 , "◆ " + I18n.get( "figures.modelled" ) , { fill: pal.series[ 0 ] , "font-size": 9.5 } );
    } );
    if ( response ) this.nextTrials( svg , pal , hatch , parts , total , view , X , bar , panel );
    this.ruler( svg , pal , 16 , bar + 62 - 2 , full , view );
    if ( response ) this.hrfPanel( svg , pal , doc , response , view , X , panel , rows );
    if ( this.picturesNeeded( doc ).some( ( sha ) => this.pictures[ sha ] === undefined ) ) {
      this.load( doc ).then( ( fresh ) => { if ( fresh ) Designer.repaint( Nav.current() ); } );
    }
    return svg;
  },

  // -- predicted responses under a trial ---------------------------------------

  HRF_HEIGHT: 140,
  // Shading for the time a response shares with earlier ones and with later
  // trials', distinct from the series colours the curves use.
  SHADE: { light: { earlier: "#e8a317" , next: "#c2185b" } , dark: { earlier: "#f0b93a" , next: "#ec5f95" } },

  // The trials after this one, ghosted, from the end of the strip to the end
  // of the view, with a dashed line at each trial boundary down to the panel.
  nextTrials( svg , pal , hatch , parts , total , view , X , bar , panel ) {
    if ( !( total > 0 ) ) return;
    const defs = Charts.node( "defs" , {} , svg );
    const id = Charts.uid( "clip" );
    const clip = Charts.node( "clipPath" , { id: id } , defs );
    Charts.node( "rect" , { x: X( total ) , y: bar - 20 , width: Math.max( 0 , X( view ) - X( total ) + 1 ) , height: 64 } , clip );
    const group = Charts.node( "g" , { "clip-path": "url(#" + id + ")" } , svg );
    const ghost = parts.map( ( p ) => Object.assign( {} , p , { muted: true , label: "" , short: "" , sub: "" } ) );
    const width = X( total ) - X( 0 );
    for ( let r = 1; r * total < view - 1e-9; r += 1 ) {
      this.strip( group , pal , hatch , X( r * total ) , bar , width , 40 , ghost );
      const x0 = X( r * total );
      if ( X( view ) - x0 > 70 ) Charts.text( svg , x0 + 4 , bar - 8 , I18n.get( r === 1 ? "figures.next_trial" : "figures.later_trial" ) , { fill: pal.muted , "font-size": 10 } );
    }
    for ( let r = 1; r * total < view - 1e-9; r += 1 ) {
      Charts.node( "line" , { x1: X( r * total ) , x2: X( r * total ) , y1: bar - 18 , y2: panel + this.HRF_HEIGHT , stroke: pal.text , "stroke-width": 1 , "stroke-dasharray": "4 3" , "stroke-opacity": 0.6 } , svg );
    }
  },

  // Each modelled phase's predicted response as a share of its own peak, on
  // the strip's time scale: this trial's solid, the trials before and after
  // dashed, the time it shares with earlier and later responses shaded, and
  // a line of numbers per phase underneath.
  hrfPanel( svg , pal , doc , response , view , X , top , rows ) {
    const p = doc.hrf;
    const height = this.HRF_HEIGHT;
    const shade = this.SHADE[ pal === Charts.LIGHT ? "light" : "dark" ];
    const curves = Efficiency.trialCurves( response , p , view , Math.max( 0.02 , view / 800 ) );
    const t = curves.t;
    let lo = -0.1;
    curves.curves.forEach( ( c ) => c.values.forEach( ( v ) => { if ( v < lo ) lo = v; } ) );
    lo = Math.min( -0.1 , Math.floor( lo * 10 ) / 10 );
    const hi = 1.05;
    const Y = ( v ) => top + 8 + ( hi - v ) / ( hi - lo ) * ( height - 8 );
    const colour = ( j ) => pal.series[ j % pal.series.length ];
    const line = ( values ) => values.map( ( v , k ) => X( t[ k ] ).toFixed( 1 ) + "," + Y( v ).toFixed( 1 ) ).join( " " );
    const area = ( values ) => line( values ) + " " + X( t[ t.length - 1 ] ).toFixed( 1 ) + "," + Y( 0 ).toFixed( 1 ) + " " + X( t[ 0 ] ).toFixed( 1 ) + "," + Y( 0 ).toFixed( 1 );
    const left = X( 0 );
    const right = X( view );

    // This trial's phase boundaries, faint, so each curve can be read against its phase.
    response.starts.concat( [ response.period ] ).forEach( ( s ) => {
      if ( s > 0 && s < view ) Charts.node( "line" , { x1: X( s ) , x2: X( s ) , y1: top , y2: top + height , stroke: pal.grid } , svg );
    } );
    Charts.node( "line" , { x1: left , x2: right , y1: Y( 0 ) , y2: Y( 0 ) , stroke: pal.axis } , svg );
    Charts.node( "line" , { x1: left , x2: right , y1: Y( 1 ) , y2: Y( 1 ) , stroke: pal.grid } , svg );
    const level = Efficiency.OVERLAP_LEVEL;
    Charts.node( "line" , { x1: left , x2: right , y1: Y( level ) , y2: Y( level ) , stroke: pal.muted , "stroke-dasharray": "2 3" , "stroke-width": 0.8 } , svg );
    Charts.text( svg , right , Y( level ) - 3 , I18n.get( "figures.hrf_level" ).replace( "{level}" , Math.round( level * 100 ) ) , { "text-anchor": "end" , fill: pal.muted , "font-size": 9 } );
    Charts.text( svg , left + 2 , Y( 1 ) - 3 , I18n.get( "figures.hrf_axis" ) , { fill: pal.muted , "font-size": 9.5 } );

    curves.fills.forEach( ( f ) => {
      if ( f.earlier.some( ( v ) => v !== 0 ) ) Charts.node( "polygon" , { points: area( f.earlier ) , fill: shade.earlier , "fill-opacity": 0.4 } , svg );
      if ( f.next.some( ( v ) => v !== 0 ) ) Charts.node( "polygon" , { points: area( f.next ) , fill: shade.next , "fill-opacity": 0.4 } , svg );
    } );
    curves.curves.filter( ( c ) => c.r !== 0 ).forEach( ( c ) => {
      Charts.node( "polyline" , { points: line( c.values ) , fill: "none" , stroke: colour( c.j ) , "stroke-width": 1.2 , "stroke-dasharray": "4 3" , "stroke-opacity": 0.55 } , svg );
    } );
    curves.curves.filter( ( c ) => c.r === 0 ).forEach( ( c ) => {
      Charts.node( "polyline" , { points: line( c.values ) , fill: "none" , stroke: colour( c.j ) , "stroke-width": 2 } , svg );
    } );
    // Where each response settles back within the level, for good.
    response.traces.forEach( ( trace , j ) => {
      const x = X( trace.window.end );
      Charts.node( "line" , { x1: x , x2: x , y1: Y( 0 ) - 7 , y2: Y( 0 ) + 7 , stroke: colour( j ) , "stroke-width": 1.5 } , svg );
    } );

    // The key to the shading, then one line of numbers per modelled phase.
    const pct = ( f ) => Charts.number( Math.round( f * 1000 ) / 10 );
    const sec = ( x ) => Charts.number( Math.round( x * 10 ) / 10 );
    const swatch = ( x , y , fill , opacity ) => Charts.node( "rect" , { x: x , y: y - 9 , width: 10 , height: 10 , rx: 2 , fill: fill , "fill-opacity": opacity } , svg );
    let x = 16;
    [ [ shade.earlier , "figures.hrf_earlier" ] , [ shade.next , "figures.hrf_next" ] ].forEach( ( [ fill , key ] ) => {
      swatch( x , rows , fill , 0.4 );
      const text = I18n.get( key );
      Charts.text( svg , x + 14 , rows , text , { fill: pal.muted , "font-size": 10 } );
      x += 14 + text.length * 5.6 + 18;
    } );
    Charts.text( svg , x , rows , I18n.get( "figures.hrf_dashed" ) , { fill: pal.muted , "font-size": 10 } );
    response.traces.forEach( ( trace , j ) => {
      const y = rows + 18 * ( j + 1 );
      swatch( 16 , y , colour( j ) , 1 );
      Charts.text( svg , 30 , y , I18n.get( "figures.hrf_row" )
        .replace( "{phase}" , trace.label )
        .replace( "{window}" , sec( trace.window.seconds ) )
        .replace( "{earlier}" , pct( trace.fromEarlier.fraction ) ).replace( "{es}" , sec( trace.fromEarlier.seconds ) )
        .replace( "{next}" , pct( trace.intoNext.fraction ) ).replace( "{ns}" , sec( trace.intoNext.seconds ) ) , { fill: pal.text , "font-size": 10.5 } );
    } );
  },

  // -- a run ---------------------------------------------------------------

  // The run figure is drawn in Wright State's colours whatever the theme or
  // the trial types' own colours: its frame from ThemePalettes.wsu, and each
  // trial type one hue of the old planner's trace ramp, by its place in the
  // experiment's list of trial types.
  TYPE_RAMP: [ "#046a38" , "#ae8643" , "#1a4f8a" , "#8a3a34" , "#0e7c86" , "#7a3a91" ],

  wsuPalette( light ) {
    const wsu = ThemePalettes.wsu;
    const base = Charts.palette( light );
    if ( base === Charts.LIGHT ) {
      return Object.assign( {} , base , {
        text: wsu.black , heading: wsu.dark_green , muted: "#5a6560" , grid: "#e3e1d6" , axis: "#9aa39a" , band: wsu.deep_gold ,
        quiet: "#b9c0b4" , rest: wsu.beige , tile: wsu.off_white , tileEdge: wsu.faded_gold , series: this.TYPE_RAMP,
      } );
    }
    return Object.assign( {} , base , {
      background: "#16222b" , text: "#ece9df" , heading: wsu.beige , muted: "#a9b1a8" , grid: "#2a3640" , axis: "#6f7a72" , band: wsu.gold ,
      quiet: "#6f7a72" , rest: "#8c8550" , tile: "#1b2731" , tileEdge: "#2c3328" , series: this.TYPE_RAMP,
    } );
  },

  typeColor( doc , tt ) {
    const index = tt ? doc.trial_types.findIndex( ( t ) => t.id === tt.id ) : -1;
    return this.TYPE_RAMP[ Math.max( 0 , index ) % this.TYPE_RAMP.length ];
  },

  runParts( doc , run , info , pal ) {
    const parts = [];
    const add = ( p ) => { if ( p.seconds > 0 ) parts.push( p ); };
    add( { label: I18n.get( "runs.dummies" ) , short: I18n.get( "figures.dummies_short" ) , seconds: info.dummy * info.tr , muted: true , color: pal.quiet } );
    add( { label: I18n.get( "runs.lead_in" ) , seconds: Timing.leadSpan( run.lead_in , Timing.scan( doc , run ).tr ).mean , muted: true , color: pal.quiet } );
    let left = run.blocks.reduce( ( n , b ) => n + b.repeat , 0 );
    run.blocks.forEach( ( block , index ) => {
      const blockInfo = info.blocks.find( ( b ) => b.block === block );
      const first = block.mix.length ? Timing.trialTypeById( doc , block.mix[ 0 ].trial_type ) : null;
      for ( let r = 0; r < block.repeat; r += 1 ) {
        add( { label: block.name || I18n.get( "runs.block" ) + " " + ( index + 1 ) , seconds: blockInfo.one.mean , color: this.typeColor( doc , first ) , block: block , first: r === 0 && index === 0 } );
        left -= 1;
        if ( left > 0 && block.rest_after.seconds > 0 ) add( { label: I18n.get( "runs.rest_short" ) , seconds: block.rest_after.seconds , muted: true , color: pal.rest } );
      }
    } );
    add( { label: I18n.get( "runs.lead_out" ) , seconds: Timing.leadSpan( run.lead_out , Timing.scan( doc , run ).tr ).mean , muted: true , color: pal.quiet } );
    return parts;
  },

  // The trial types a run uses, in the experiment's order.
  runTypes( doc , info ) {
    return doc.trial_types.filter( ( tt ) => info.counts[ tt.id ] > 0 );
  },

  // Key numbers for the tiles across the top of the run figure.
  runFacts( doc , run , info ) {
    const t = ( key ) => I18n.get( "figures." + key );
    const lead = Timing.leadSpan( run.lead_in , info.tr ).mean;
    const inBlocks = run.blocks.reduce( ( s , block ) => {
      const blockInfo = info.blocks.find( ( b ) => b.block === block );
      return s + blockInfo.one.mean * block.repeat;
    } , 0 );
    const repeats = run.blocks.reduce( ( n , b ) => n + b.repeat , 0 );
    const jittered = info.total.max - info.total.min > 1e-6;
    const volumes = info.volumes.min === info.volumes.max ? String( info.volumes.max ) : info.volumes.min + "–" + info.volumes.max;
    return [
      { label: t( "fact_length" ) , value: Timing.clock( info.total.mean ) , sub: jittered ? t( "fact_length_range" ).replace( "{min}" , Timing.clock( info.total.min ) ).replace( "{max}" , Timing.clock( info.total.max ) ) : t( "fact_length_fixed" ) },
      { label: t( "fact_volumes" ) , value: volumes , sub: t( "fact_tr" ).replace( "{tr}" , Charts.number( info.tr ) ) },
      { label: t( "fact_dummies" ) , value: String( info.dummy ) , sub: t( "fact_seconds" ).replace( "{s}" , Charts.number( info.dummy * info.tr ) ) },
      { label: t( "fact_first" ) , value: Timing.clock( info.dummy * info.tr + lead ) , sub: t( "fact_first_sub" ) },
      { label: t( "fact_trials" ) , value: String( info.trials ) , sub: t( "fact_trials_sub" ).replace( "{n}" , repeats ) },
      { label: t( "fact_share" ) , value: info.total.mean > 0 ? Math.round( inBlocks / info.total.mean * 100 ) + "%" : "–" , sub: t( "fact_share_sub" ) },
    ];
  },

  // Tiles in rows across the full width from y; returns the y below them.
  tiles( svg , pal , facts , w , y ) {
    const gap = 8;
    const columns = w >= 760 ? facts.length : Math.ceil( facts.length / 2 );
    const tw = ( w - 32 - gap * ( columns - 1 ) ) / columns;
    const th = 52;
    facts.forEach( ( fact , i ) => {
      const left = 16 + ( i % columns ) * ( tw + gap );
      const top = y + Math.floor( i / columns ) * ( th + gap );
      Charts.node( "rect" , { x: left , y: top , width: tw , height: th , rx: 4 , fill: pal.tile , stroke: pal.tileEdge } , svg );
      Charts.node( "rect" , { x: left , y: top , width: 3 , height: th , rx: 1.5 , fill: pal.band } , svg );
      Charts.text( svg , left + 11 , top + 15 , fact.label.toUpperCase() , { fill: pal.muted , "font-size": 9 , "font-weight": 600 , "letter-spacing": 0.6 } );
      Charts.text( svg , left + 11 , top + 34 , fact.value , { fill: pal.heading , "font-size": 16 , "font-weight": 700 } );
      if ( fact.sub ) Charts.text( svg , left + 11 , top + 46 , fact.sub , { fill: pal.muted , "font-size": 9 } );
    } );
    return y + Math.ceil( facts.length / columns ) * ( th + gap ) - gap;
  },

  // Facts across the top; the run to scale; one repeat of the first block
  // trial by trial; then every trial type the run uses, phase by phase, on
  // one shared scale so their lengths compare.
  run( doc , run , light , size ) {
    const pal = this.wsuPalette( light );
    const w = Math.max( this.MIN_WIDTH , Math.round( size || this.WIDTH ) );
    const svg = Charts.svg( w , 400 , pal );
    const hatch = this.hatch( svg , pal );
    const inkHatch = this.hatch( svg , pal , pal.text );
    const info = Timing.run( doc , run );
    this.title( svg , pal , run.name || I18n.get( "runs.unnamed" ) , I18n.get( "figures.run_sub" )
      .replace( "{trials}" , info.trials ).replace( "{length}" , Timing.clock( info.total.mean ) ).replace( "{tr}" , info.tr ).replace( "{volumes}" , info.volumes.max ) );
    const x = 112;
    const width = w - x - 16;
    const label = ( y , text ) => Charts.text( svg , 16 , y , text , { fill: pal.heading , "font-size": 11 , "font-weight": 600 } );
    let y = this.tiles( svg , pal , this.runFacts( doc , run , info ) , w , 52 );

    // A key to the trial types and what in them is jittered.
    const types = this.runTypes( doc , info );
    const keyEntries = types.map( ( tt ) => ( {
      color: this.typeColor( doc , tt ) ,
      text: I18n.get( "figures.key_type" ).replace( "{name}" , tt.name || I18n.get( "trials.unnamed" ) ).replace( "{count}" , info.counts[ tt.id ] ).replace( "{length}" , Timing.clock( Timing.trial( doc , tt , info.tr ).mean ) ),
    } ) );
    // One entry per jittered phase name and range: in one type's colour, or
    // neutral when several types share it.
    const jitter = new Map();
    types.forEach( ( tt ) => tt.phases.forEach( ( phase ) => {
      if ( phase.duration.kind === "fixed" ) return;
      const text = I18n.get( "figures.key_jitter_phase" ).replace( "{phase}" , phase.name || "–" ).replace( "{range}" , Timing.describe( Timing.span( phase.duration , info.tr ) ) );
      const entry = jitter.get( text );
      if ( entry ) entry.color = entry.color === this.typeColor( doc , tt ) ? entry.color : pal.quiet;
      else jitter.set( text , { color: this.typeColor( doc , tt ) , hatched: true , pattern: inkHatch , text: text } );
    } ) );
    jitter.forEach( ( entry ) => keyEntries.push( entry ) );
    const keyRows = this.legendRows( keyEntries , w );
    this.legend( svg , pal , hatch , keyRows , y + 12 );
    y += 12 + keyRows.length * 18 + 10;

    // The run.
    const runParts = this.runParts( doc , run , info , pal );
    label( y + 22 , I18n.get( "figures.row_run" ) );
    const placedRun = this.strip( svg , pal , hatch , x , y , width , 36 , runParts );
    this.ruler( svg , pal , x , y + 40 , width , runParts.reduce( ( s , p ) => s + p.seconds , 0 ) );
    const runBottom = y + 36;
    y += 92;

    // One repeat of the first block, trial by trial, in the order the mix
    // lists them (the real order is drawn per run).
    const firstBlock = placedRun.find( ( p ) => p.part.first );
    if ( firstBlock ) {
      const trialParts = [];
      firstBlock.part.block.mix.forEach( ( entry ) => {
        const tt = Timing.trialTypeById( doc , entry.trial_type );
        if ( !tt ) return;
        for ( let k = 0; k < entry.count; k += 1 ) trialParts.push( { label: "" , seconds: Timing.trial( doc , tt , info.tr ).mean , color: this.typeColor( doc , tt ) } );
      } );
      if ( trialParts.length ) {
        label( y + 19 , I18n.get( "figures.row_block" ) );
        this.connector( svg , pal , firstBlock.x0 , firstBlock.x1 , runBottom , x , x + width , y );
        this.strip( svg , pal , hatch , x , y , width , 30 , trialParts );
        y += 30 + 30;
      }
    }

    // Every trial type the run uses, against the longest one's mean.
    if ( types.length ) {
      label( y - 6 , I18n.get( "figures.row_trial" ) );
      const longest = Math.max( ...types.map( ( tt ) => this.phaseParts( doc , tt , info.tr ).reduce( ( s , p ) => s + p.seconds , 0 ) ) , 1e-9 );
      const chars = Math.floor( ( x - 30 - 8 ) / 6.2 );
      types.forEach( ( tt ) => {
        const color = this.typeColor( doc , tt );
        const phases = this.phaseParts( doc , tt , info.tr , color );
        const seconds = phases.reduce( ( s , p ) => s + p.seconds , 0 );
        const name = tt.name || I18n.get( "trials.unnamed" );
        Charts.node( "rect" , { x: 16 , y: y + 10 , width: 10 , height: 10 , rx: 2 , fill: color } , svg );
        const text = Charts.text( svg , 31 , y + 19 , name.length > chars ? name.slice( 0 , chars - 1 ) + "…" : name , { fill: pal.text , "font-size": 11 } );
        Charts.node( "title" , {} , text ).textContent = name;
        this.strip( svg , pal , hatch , x , y , width * ( seconds / longest ) , 30 , phases );
        Charts.text( svg , x + width * ( seconds / longest ) + 4 , y + 19 , seconds / longest < 0.9 ? Charts.number( Math.round( seconds * 10 ) / 10 ) + " s" : "" , { fill: pal.muted , "font-size": 10 } );
        y += 38;
      } );
      this.ruler( svg , pal , x , y - 4 , width , longest , I18n.get( "figures.seconds_mean" ) );
      y += 34;
    }

    const h = Math.round( y + 4 );
    svg.setAttribute( "viewBox" , "0 0 " + w + " " + h );
    svg.setAttribute( "height" , h );
    svg.querySelector( "rect" ).setAttribute( "height" , h );
    return svg;
  },

  // -- the whole study --------------------------------------------------------

  // The overview is one widescreen slide (16:9) whatever the screen: the page
  // shows it scaled to fit, the downloads at this size.
  SLIDE_W: 1920,
  SLIDE_H: 1080,

  // Every session type at its count, for everyone, against the hours you
  // have, with a key grouped the way the Sessions tab files them.
  overview( doc , light ) {
    const pal = Charts.palette( light );
    const W = this.SLIDE_W;
    const H = this.SLIDE_H;
    const pad = 56;
    const budget = Timing.budget( doc );
    const people = doc.budget.participants;
    const rows = budget.rows.map( ( row , index ) => ( { row: row , color: Overview.color( index ) , hours: row.hours * people } ) ).filter( ( r ) => r.hours > 0 );
    const groups = this.overviewGroups( doc , rows );
    const ordered = [];
    groups.forEach( ( g ) => g.lines.forEach( ( l ) => { if ( l.entry ) ordered.push( l.entry ); } ) );

    const svg = Charts.svg( W , H , pal );
    const hatch = this.hatch( svg , pal );
    const key = budget.available > 0 ? "figures.overview_title" : "figures.overview_title_open";
    Charts.text( svg , pad , 84 , doc.name || I18n.get( "experiments.untitled" ) , { "font-size": 44 , "font-weight": 600 , fill: pal.heading || pal.text } );
    Charts.text( svg , pad , 128 , I18n.get( key ).replace( "{used}" , Timing.hours( budget.used ) ).replace( "{available}" , Timing.hours( budget.available ) ) , { "font-size": 28 , fill: pal.muted } );

    // The bars.
    const x = pad + 150;
    const width = W - x - pad - 130;
    const scale = Math.max( budget.available , budget.used , 1e-9 );
    const X = ( hours ) => x + ( hours / scale ) * width;
    const step = Charts.niceStep( scale , Math.max( 3 , Math.round( width / 160 ) ) );
    for ( let t = 0; t <= scale + 1e-9; t += step ) {
      Charts.node( "line" , { x1: X( t ) , x2: X( t ) , y1: 196 , y2: 362 , stroke: pal.axis , "stroke-opacity": 0.4 , "stroke-width": 1.5 } , svg );
      Charts.text( svg , X( t ) , 186 , Charts.number( t ) + " h" , { "text-anchor": "middle" , fill: pal.muted , "font-size": 22 } );
    }
    const label = ( y , text ) => Charts.text( svg , x - 18 , y , text , { "text-anchor": "end" , fill: pal.muted , "font-size": 26 , "font-weight": 600 } );
    label( 254 , I18n.get( "figures.row_study" ) );
    this.strip( svg , pal , hatch , x , 206 , X( budget.used ) - x , 76 , ordered.map( ( e ) => ( { label: e.name + " ×" + e.count , short: " " , seconds: e.hours * 3600 , color: e.color } ) ) );
    Charts.text( svg , X( budget.used ) + 12 , 254 , Timing.hours( budget.used ) , { fill: pal.text , "font-size": 26 } );
    if ( budget.available > 0 ) {
      label( 340 , I18n.get( "figures.row_available" ) );
      const over = budget.used > budget.available;
      Charts.node( "rect" , { x: x , y: 312 , width: X( budget.available ) - x , height: 38 , rx: 4 , fill: "none" , stroke: pal.axis , "stroke-width": 1.5 } , svg );
      Charts.node( "rect" , { x: x , y: 312 , width: X( Math.min( budget.used , budget.available ) ) - x , height: 38 , rx: 4 , fill: over ? pal.series[ 3 ] : pal.series[ 0 ] , "fill-opacity": 0.75 } , svg );
      Charts.text( svg , X( Math.max( budget.available , budget.used ) ) + 12 , 340 , Math.round( ( budget.used / budget.available ) * 100 ) + "%" , { fill: pal.text , "font-size": 26 } );
    }

    // The key, between the bars and the footer.
    this.overviewKey( svg , pal , groups , pad , 412 , W - 2 * pad , H - 84 - 412 );

    const runs = budget.rows.reduce( ( n , r ) => n + r.info.runs * r.session.count , 0 ) * people;
    const trials = budget.rows.reduce( ( n , r ) => n + r.info.trials * r.session.count , 0 ) * people;
    const data = Timing.dataVolume( doc );
    let footer = I18n.get( "figures.overview_footer" ).replace( "{sessions}" , Timing.calendar( doc ).sessions ).replace( "{runs}" , runs ).replace( "{trials}" , trials );
    if ( data.total > 0 ) footer += " · " + Timing.size( data.total );
    Charts.node( "line" , { x1: pad , x2: W - pad , y1: H - 76 , y2: H - 76 , stroke: pal.axis , "stroke-opacity": 0.4 , "stroke-width": 1.5 } , svg );
    Charts.text( svg , pad , H - 36 , footer , { fill: pal.muted , "font-size": 24 } );
    return svg;
  },

  // The overview's key in groups, one per top-level session folder in the
  // Sessions tab's order, then the sessions in no folder. A group's lines:
  // { heading }, { sub } for a folder inside it (its path), { entry }.
  // With no folders there is one group and no heading.
  overviewGroups( doc , rows ) {
    const folders = doc.session_folders || [];
    const known = new Set( folders.map( ( f ) => f.id ) );
    const entry = ( r ) => {
      const name = r.row.session.name || I18n.get( "sessions.unnamed" );
      const count = r.row.session.count * doc.budget.participants;
      return { name: name , count: count , hours: r.hours , color: r.color,
        text: I18n.get( "figures.key_session" ).replace( "{name}" , name ).replace( "{count}" , count ).replace( "{hours}" , Timing.hours( r.hours ) ) };
    };
    const inFolder = ( id ) => rows.filter( ( r ) => ( known.has( r.row.session.folder ) ? r.row.session.folder : "" ) === id ).map( entry );
    const children = ( parent ) => folders.filter( ( f ) => ( f.parent || "" ) === parent );
    const groups = [];
    children( "" ).forEach( ( top ) => {
      const lines = [ { heading: top.name || I18n.get( "folders.unnamed" ) } ];
      inFolder( top.id ).forEach( ( e ) => lines.push( { entry: e } ) );
      const walk = ( parent , path ) => children( parent ).forEach( ( f ) => {
        const here = path.concat( f.name || "?" );
        const own = inFolder( f.id );
        if ( own.length ) {
          lines.push( { sub: here.join( " / " ) } );
          own.forEach( ( e ) => lines.push( { entry: e } ) );
        }
        walk( f.id , here );
      } );
      walk( top.id , [] );
      if ( lines.length > 1 ) groups.push( { lines: lines } );
    } );
    const loose = inFolder( "" );
    if ( loose.length ) groups.push( { lines: ( groups.length ? [ { heading: I18n.get( "folders.no_folder" ) } ] : [] ).concat( loose.map( ( e ) => ( { entry: e } ) ) ) } );
    return groups;
  },

  // Lays the groups out in up to four columns inside the box (x, y, w, h),
  // at the largest type at which everything fits, long names wrapped.
  overviewKey( svg , pal , groups , x , y , w , h ) {
    if ( !groups.length ) return;
    const MAX_COLS = 4;
    const GAP = 48;
    const CHAR = 0.55;   // a character's width, as a share of the font size
    // Each line, laid out at font size f in a column of width cw: its pieces.
    const measure = ( line , f , cw ) => {
      if ( line.heading ) return { line: line , size: f * 1.1 , height: f * 1.9 , text: [ line.heading ] };
      if ( line.sub ) return { line: line , size: f * 0.95 , height: f * 1.6 , text: [ line.sub ] };
      const room = Math.max( 8 , Math.floor( ( cw - f * 1.3 ) / ( f * CHAR ) ) );
      const wrapped = [];
      let current = "";
      line.entry.text.split( " " ).forEach( ( word ) => {
        if ( current && ( current + " " + word ).length > room ) {
          wrapped.push( current );
          current = word;
        } else current = current ? current + " " + word : word;
      } );
      if ( current ) wrapped.push( current );
      return { line: line , size: f , height: f * 1.25 * wrapped.length + f * 0.45 , text: wrapped };
    };
    // Columns of measured lines for font size f, or null if they won't fit.
    // With up to four groups, each gets whole columns of its own, and a tall
    // one is spread over more of them; with more, groups share columns.
    const plan = ( f ) => {
      if ( groups.length > MAX_COLS ) {
        const cw = ( w - GAP * ( MAX_COLS - 1 ) ) / MAX_COLS;
        const cols = Array.from( { length: MAX_COLS } , () => ( { lines: [] , height: 0 } ) );
        groups.forEach( ( g ) => {
          const lines = g.lines.map( ( l ) => measure( l , f , cw ) );
          const col = cols.reduce( ( p , q ) => ( q.height < p.height ? q : p ) );
          const gap = col.lines.length ? f * 1.2 : 0;
          lines.forEach( ( m , i ) => col.lines.push( Object.assign( { gap: i === 0 ? gap : 0 } , m ) ) );
          col.height += gap + lines.reduce( ( sum , m ) => sum + m.height , 0 );
        } );
        return cols.every( ( c ) => c.height <= h ) ? { cols: cols , cw: cw } : null;
      }
      for ( let n = groups.length; n <= MAX_COLS; n += 1 ) {
        const cw = ( w - GAP * ( n - 1 ) ) / n;
        const measured = groups.map( ( g ) => g.lines.map( ( l ) => measure( l , f , cw ) ) );
        const heights = measured.map( ( lines ) => lines.reduce( ( sum , m ) => sum + m.height , 0 ) );
        const spans = groups.map( () => 1 );
        for ( let extra = n - groups.length; extra > 0; extra -= 1 ) {
          let tallest = 0;
          heights.forEach( ( hh , i ) => { if ( hh / spans[ i ] > heights[ tallest ] / spans[ tallest ] ) tallest = i; } );
          spans[ tallest ] += 1;
        }
        const cols = [];
        measured.forEach( ( lines , i ) => {
          const own = Array.from( { length: spans[ i ] } , () => ( { lines: [] , height: 0 } ) );
          const target = heights[ i ] / spans[ i ];
          let c = 0;
          lines.forEach( ( m ) => {
            if ( own[ c ].lines.length && c < own.length - 1 && own[ c ].height + m.height / 2 > target ) c += 1;
            own[ c ].lines.push( m );
            own[ c ].height += m.height;
          } );
          cols.push( ...own );
        } );
        if ( cols.every( ( c ) => c.height <= h ) ) return { cols: cols , cw: cw };
      }
      return null;
    };
    let f = 26;
    let layout = plan( f );
    while ( !layout && f > 10 ) {
      f -= 1;
      layout = plan( f );
    }
    if ( !layout ) layout = plan( 10 ) || { cols: [] , cw: 0 };
    layout.cols.forEach( ( col , c ) => {
      const left = x + c * ( layout.cw + GAP );
      let top = y;
      col.lines.forEach( ( m ) => {
        top += m.gap || 0;
        if ( top + m.height > y + h + 1 ) return;
        if ( m.line.heading ) {
          Charts.text( svg , left , top + m.size , m.text[ 0 ] , { fill: pal.heading || pal.text , "font-size": m.size , "font-weight": 700 } );
          Charts.node( "line" , { x1: left , x2: left + layout.cw , y1: top + m.size * 1.45 , y2: top + m.size * 1.45 , stroke: pal.axis , "stroke-opacity": 0.5 , "stroke-width": 1.5 } , svg );
        } else if ( m.line.sub ) {
          Charts.text( svg , left , top + m.size * 1.15 , m.text[ 0 ] , { fill: pal.muted , "font-size": m.size , "font-weight": 600 , "font-style": "italic" } );
        } else {
          const s = m.size * 0.8;
          Charts.node( "rect" , { x: left , y: top + m.size * 0.15 , width: s , height: s , rx: s * 0.2 , fill: m.line.entry.color , "fill-opacity": 0.9 } , svg );
          const text = Charts.text( svg , left + m.size * 1.3 , top + m.size * 0.9 , "" , { fill: pal.text , "font-size": m.size } );
          m.text.forEach( ( part , i ) => Charts.node( "tspan" , { x: left + m.size * 1.3 , dy: i ? m.size * 1.25 : 0 } , text ).textContent = part );
          Charts.node( "title" , {} , text ).textContent = m.line.entry.text;
        }
        top += m.height;
      } );
    } );
  },

  // -- legends ---------------------------------------------------------------

  // Entries [{ text, ... }] laid out in rows that fit width w, each entry
  // given its x offset (at). A swatch and gap take 26 px before the text.
  legendRows( entries , w ) {
    const rows = [];
    let line = [];
    let used = 0;
    entries.forEach( ( entry ) => {
      const need = ( entry.bare ? 14 : 26 ) + entry.text.length * 5.8;
      if ( line.length && used + need > w - 32 ) {
        rows.push( line );
        line = [];
        used = 0;
      }
      line.push( Object.assign( { at: used } , entry ) );
      used += need;
    } );
    if ( line.length ) rows.push( line );
    return rows;
  },

  // A row of legendRows(), starting at y. An entry's swatch is a colour
  // (muted, hatched), a whisker, or nothing (bare).
  legend( svg , pal , hatch , rows , y ) {
    rows.forEach( ( entries , row ) => entries.forEach( ( entry ) => {
      const top = y + row * 18;
      const left = 16 + entry.at;
      if ( entry.whisker ) {
        Charts.node( "line" , { x1: left , x2: left + 14 , y1: top + 5.5 , y2: top + 5.5 , stroke: pal.text } , svg );
        [ left , left + 14 ].forEach( ( px ) => Charts.node( "line" , { x1: px , x2: px , y1: top + 1.5 , y2: top + 9.5 , stroke: pal.text } , svg ) );
        Charts.node( "circle" , { cx: left + 6 , cy: top + 5.5 , r: 2.5 , fill: pal.text } , svg );
      } else if ( !entry.bare ) {
        Charts.node( "rect" , { x: left , y: top , width: 11 , height: 11 , rx: 2 , fill: entry.color , "fill-opacity": entry.muted ? 0.35 : 0.9 } , svg );
        if ( entry.hatched ) Charts.node( "rect" , { x: left , y: top , width: 11 , height: 11 , rx: 2 , fill: entry.pattern || hatch } , svg );
      }
      const text = Charts.text( svg , left + ( entry.bare ? 0 : entry.whisker ? 20 : 16 ) , top + 10 , entry.text , { fill: pal.muted , "font-size": 10.5 } );
      if ( entry.number ) {
        text.textContent = "";
        Charts.node( "tspan" , { "font-weight": 700 , fill: pal.text } , text ).textContent = entry.number + " ";
        Charts.node( "tspan" , {} , text ).textContent = entry.rest;
      }
    } ) );
  },

  // Whether session figures carry their key and step list: a choice kept in
  // this browser, on unless turned off.
  sessionKeyStore: "figures-session-key",
  sessionKey() {
    try {
      return window.localStorage.getItem( this.sessionKeyStore ) !== "off";
    } catch ( error ) {
      return true;
    }
  },

  setSessionKey( on ) {
    try {
      if ( on ) window.localStorage.removeItem( this.sessionKeyStore );
      else window.localStorage.setItem( this.sessionKeyStore , "off" );
    } catch ( error ) { /* not remembered */ }
  },

  // -- a session -------------------------------------------------------------

  // The session's steps to scale, numbered in console order, with each run's
  // start under it, the spread jitter gives the whole session, a clock ruler,
  // and (unless turned off) a key and the numbered steps by name.
  session( doc , session , light , size , options ) {
    const settings = options || {};
    const showKey = settings.key === undefined ? this.sessionKey() : settings.key;
    const pal = Charts.palette( light );
    const w = Math.max( this.MIN_WIDTH , Math.round( size || this.WIDTH ) );
    const info = Timing.session( doc , session );
    const data = Timing.sessionData( doc , session );
    const runColor = ( run ) => pal.series[ Math.max( 0 , doc.runs.indexOf( run ) ) % pal.series.length ];
    const x = 16;
    const width = w - 32;
    let number = 0;
    const parts = Timing.items( doc , session ).filter( ( item ) => item.seconds.mean > 0 ).map( ( item ) => {
      const sub = Timing.clock( item.seconds.mean );
      if ( item.kind === "run" ) {
        const name = item.run ? item.run.name || I18n.get( "runs.unnamed" ) : "?";
        return { kind: "run" , name: name , run: item.run , seconds: item.seconds.mean , color: item.run ? runColor( item.run ) : pal.axis , sub: sub , number: ++number };
      }
      if ( item.kind === "scan" ) return { kind: "scan" , name: item.step.name || I18n.get( "sessions.kind_scan" ) , seconds: item.seconds.mean , color: pal.muted , sub: sub , number: ++number };
      if ( item.auto ) return { kind: "auto" , name: I18n.get( "figures.key_auto_break" ) , seconds: item.seconds.mean , muted: true , color: pal.axis , hatched: true , sub: sub };
      return { kind: "break" , name: item.step.name || I18n.get( "sessions.kind_break" ) , seconds: item.seconds.mean , muted: true , color: pal.axis , sub: sub , number: ++number };
    } );
    const total = parts.reduce( ( s , p ) => s + p.seconds , 0 ) || 1;
    // A block shows its name when it fits, else its step number.
    parts.forEach( ( p ) => {
      const pw = ( p.seconds / total ) * width;
      const fits = ( text ) => pw > text.length * 6.4 + 8;
      p.label = ( p.number ? p.number + ". " : "" ) + p.name;
      if ( fits( p.name ) ) p.short = p.name;
      else if ( p.number && fits( String( p.number ) ) ) p.short = String( p.number );
      else p.short = " ";
    } );

    // The key: each run once, then the other kinds that appear.
    const keyEntries = [];
    const runs = [];
    parts.forEach( ( p ) => {
      if ( p.kind !== "run" ) return;
      const seen = runs.find( ( r ) => r.run === p.run && r.name === p.name );
      if ( seen ) seen.times += 1;
      else runs.push( { run: p.run , name: p.name , color: p.color , seconds: p.seconds , times: 1 } );
    } );
    runs.forEach( ( r ) => keyEntries.push( { color: r.color , text: I18n.get( "figures.key_run" ).replace( "{name}" , r.name ).replace( "{times}" , r.times ).replace( "{length}" , Timing.clock( r.seconds ) ) } ) );
    if ( parts.some( ( p ) => p.kind === "scan" ) ) keyEntries.push( { color: pal.muted , text: I18n.get( "sessions.kind_scan" ) } );
    if ( parts.some( ( p ) => p.kind === "break" ) ) keyEntries.push( { color: pal.axis , muted: true , text: I18n.get( "sessions.kind_break" ) } );
    if ( parts.some( ( p ) => p.kind === "auto" ) ) keyEntries.push( { color: pal.axis , muted: true , hatched: true , text: I18n.get( "figures.key_auto_break_long" ).replace( "{minutes}" , session.auto_break_minutes ) } );
    const spread = info.seconds.max > info.seconds.min + 1;
    if ( spread ) keyEntries.push( { whisker: true , text: I18n.get( "figures.key_jitter" ) } );
    const keyRows = showKey ? this.legendRows( keyEntries , w ) : [];
    const stepRows = showKey ? this.legendRows( parts.filter( ( p ) => p.number ).map( ( p ) => {
      const rest = p.name + " " + p.sub;
      return { bare: true , number: p.number , rest: rest , text: p.number + " " + rest + "  " };
    } ) , w ) : [];

    const stripTop = 70;
    const stripH = 48;
    const onsetY = stripTop + stripH + 14;
    const whiskerY = onsetY + 16;
    const rulerY = whiskerY + ( spread ? 20 : 0 );
    const keyY = rulerY + 44;
    const stepsY = keyY + keyRows.length * 18 + ( keyRows.length ? 8 : 0 );
    const h = ( showKey ? stepsY + stepRows.length * 18 : rulerY + 34 ) + 6;

    const svg = Charts.svg( w , h , pal );
    const hatch = this.hatch( svg , pal );
    const darkHatch = this.hatch( svg , pal , pal.muted );
    parts.concat( keyEntries ).forEach( ( p ) => { if ( p.hatched && p.muted ) p.pattern = darkHatch; } );
    let sub = I18n.get( "figures.session_sub" ).replace( "{length}" , Timing.clock( info.seconds.mean ) ).replace( "{runs}" , info.runs ).replace( "{trials}" , info.trials );
    if ( session.count > 0 ) sub += " · " + I18n.get( "figures.session_count" ).replace( "{count}" , session.count );
    this.title( svg , pal , session.name || I18n.get( "sessions.unnamed" ) , sub );
    let split = I18n.get( "figures.session_split" ).replace( "{functional}" , Timing.clock( info.functional ) ).replace( "{overhead}" , Timing.clock( info.overhead ) );
    if ( data.bytes > 0 ) split += " · " + Timing.size( data.bytes );
    Charts.text( svg , 16 , 54 , split , { "font-size": 11 , fill: pal.muted } );

    const placed = this.strip( svg , pal , hatch , x , stripTop , width , stripH , parts );
    // When each run starts, under it, where the time fits.
    let clock = 0;
    placed.forEach( ( p ) => {
      if ( p.part.kind === "run" ) {
        const text = Timing.clock( clock );
        Charts.node( "line" , { x1: p.x0 , x2: p.x0 , y1: stripTop + stripH , y2: stripTop + stripH + 5 , stroke: pal.text } , svg );
        if ( p.x1 - p.x0 > text.length * 5.6 + 6 ) Charts.text( svg , p.x0 + 3 , onsetY , text , { fill: pal.text , "font-size": 9.5 } );
      }
      clock += p.part.seconds;
    } );
    if ( spread ) {
      const X = ( s ) => x + ( s / Math.max( total , info.seconds.max ) ) * width;
      Charts.node( "line" , { x1: X( info.seconds.min ) , x2: X( info.seconds.max ) , y1: whiskerY , y2: whiskerY , stroke: pal.text } , svg );
      [ info.seconds.min , info.seconds.max ].forEach( ( s ) => Charts.node( "line" , { x1: X( s ) , x2: X( s ) , y1: whiskerY - 5 , y2: whiskerY + 5 , stroke: pal.text } , svg ) );
      Charts.node( "circle" , { cx: X( info.seconds.mean ) , cy: whiskerY , r: 3.5 , fill: pal.text } , svg );
      const text = I18n.get( "figures.session_range" ).replace( "{min}" , Timing.clock( info.seconds.min ) ).replace( "{max}" , Timing.clock( info.seconds.max ) ).replace( "{mean}" , Timing.clock( info.seconds.mean ) );
      // After the whisker if it fits there, else before it.
      const right = X( info.seconds.max ) + 6 + text.length * 5.4 <= w - 8;
      Charts.text( svg , right ? X( info.seconds.max ) + 6 : X( info.seconds.min ) - 6 , whiskerY + 4 , text , { fill: pal.muted , "font-size": 10 , "text-anchor": right ? "start" : "end" } );
    }
    this.ruler( svg , pal , x , rulerY , width , total , I18n.get( "figures.clock" ) );
    if ( showKey ) {
      this.legend( svg , pal , hatch , keyRows , keyY );
      this.legend( svg , pal , hatch , stepRows , stepsY );
    }
    return svg;
  },

  // Every figure of a document, for the report: [{ name, make(light, width) }].
  all( doc ) {
    const out = [];
    if ( doc.sessions.length ) out.push( { name: "overview" , make: ( light , width ) => this.overview( doc , light , width ) } );
    doc.trial_types.forEach( ( tt ) => out.push( { name: "trial-" + ( tt.name || tt.id ) , make: ( light , width ) => this.trial( doc , tt , light , width ) } ) );
    doc.runs.forEach( ( run ) => out.push( { name: "run-" + ( run.name || run.id ) , make: ( light , width ) => this.run( doc , run , light , width ) } ) );
    doc.sessions.forEach( ( s ) => out.push( { name: "session-" + ( s.name || s.id ) , make: ( light , width ) => this.session( doc , s , light , width ) } ) );
    return out;
  },
};
