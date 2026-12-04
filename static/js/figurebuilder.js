// The Figure builder screen: saved grids of "Predicted response" charts
// (Trials.responseSpec), one panel per trial type, drawn as one figure to
// download, so trial types that differ in one thing (a delay, a jitter) can
// be compared side by side.
//
// A figure (doc.figures[], see schema.js) holds the trial types in panel
// order and how to draw them:
//   one_trial     each panel shows trial 1 alone, out to where its responses
//                 fade; without it, two trials back to back on the whole axis
//   trim_lead_in  each panel's time axis starts at its first modelled phase
//                 (Efficiency.leadIn), so a fixation or cue before it is cut
//                 off; the timing, and so the numbers, are unchanged
//   same_scale    every panel spans the same seconds and the same values
//   notes         the numbers under each panel
//   color_key     the legend row under each panel (curve names, shading)
//   show_calc     lines under each panel working out its shares
//   show_jitter   a line per jittered phase: drawn at its mean duration
//   columns       panels per row
//
// The figure is one SVG, the same on screen and in the download; the report
// zip and the server's figure copies carry it too (FigureBuilder.all).
const FigureBuilder = {
  name: "builder",
  selected: null,
  PANEL_WIDTH: 560,
  GAP: 12,
  TITLE_HEIGHT: 34,

  current() {
    const all = Doc.doc.figures;
    if ( !all.some( ( f ) => f.id === this.selected ) ) this.selected = all.length ? all[ 0 ].id : null;
    return all.find( ( f ) => f.id === this.selected ) || null;
  },

  focus( id ) {
    this.selected = id;
  },

  // What the address names an item by (Nav.url): its name.
  items() {
    return Doc.doc.figures;
  },

  edit( label , fn ) {
    const id = this.selected;
    Doc.change( label , ( d ) => {
      const fig = d.figures.find( ( f ) => f.id === id );
      if ( fig ) fn( fig , d );
    } );
  },

  // Whether a trial type has anything to chart.
  chartable( tt ) {
    return tt.phases.some( ( p ) => p.modelled );
  },

  // -- the figure --------------------------------------------------------------

  // Each panel's chart spec, with the view and scale the figure's options
  // give: the x axis always opens at 0 (the trial's start, or with
  // trim_lead_in its first modelled phase).
  panels( doc , fig ) {
    const list = fig.trial_types.map( ( id ) => doc.trial_types.find( ( t ) => t.id === id ) ).filter( ( tt ) => tt && this.chartable( tt ) );
    const panels = list.map( ( tt ) => {
      const result = Efficiency.trial( doc , tt , 2 );
      const shift = fig.trim_lead_in ? Efficiency.leadIn( result ) : 0;
      const end = result.t[ result.t.length - 1 ] - shift;
      const x1 = fig.one_trial ? Efficiency.singleTrialEnd( result ) + 1 - shift : end;
      return { tt: tt , result: result , shift: shift , end: end , x1: Math.min( end , x1 ) };
    } );
    if ( fig.same_scale && panels.length ) {
      const span = Math.max( ...panels.map( ( p ) => p.x1 ) );
      panels.forEach( ( p ) => { p.x1 = Math.min( p.end , span ); } );
    }
    const out = panels.map( ( p ) => ( {
      tt: p.tt,
      spec: Trials.responseSpec( doc , p.tt , p.result , {
        trim: fig.trim_lead_in , window: [ 0 , p.x1 ] , title: p.tt.name || Ui.t( "trials.unnamed" ) ,
        key: "builder." + fig.id + "." + p.tt.id , notes: fig.notes , colorKey: fig.color_key , single: fig.one_trial,
        calc: fig.show_calc , jitter: fig.show_jitter,
      } ),
      x1: p.x1,
    } ) );
    // One value range for every panel: the curves each one draws, in view.
    if ( fig.same_scale && out.length ) {
      let lo = 0;
      let hi = 0;
      out.forEach( ( p ) => p.spec.series.forEach( ( s ) => s.values.forEach( ( v , k ) => {
        const x = p.spec.t[ k ];
        if ( x < 0 || x > p.x1 ) return;
        if ( v < lo ) lo = v;
        if ( v > hi ) hi = v;
      } ) ) );
      out.forEach( ( p ) => { p.spec.y = [ lo , hi ]; } );
    }
    return out;
  },

  // The whole figure as one <svg>: its name on top, then the panels in
  // rows of fig.columns. With width (on screen), it scales to fit that;
  // without (a download), it is drawn at PANEL_WIDTH per column.
  svg( doc , fig , light , width ) {
    const pal = Charts.palette( light );
    const panels = this.panels( doc , fig );
    const cols = Math.max( 1 , Math.min( fig.columns , panels.length || 1 ) );
    const drawn = panels.map( ( p ) => Charts.drawLines( p.spec , { x0: 0 , x1: p.x1 } , this.PANEL_WIDTH , pal , true ).svg );
    const top = fig.name ? this.TITLE_HEIGHT : this.GAP;
    const rows = [];
    for ( let i = 0; i < drawn.length; i += cols ) rows.push( drawn.slice( i , i + cols ) );
    const rowHeights = rows.map( ( row ) => Math.max( ...row.map( ( s ) => Number( s.getAttribute( "height" ) ) ) ) );
    const W = cols * this.PANEL_WIDTH + ( cols + 1 ) * this.GAP;
    const H = top + rowHeights.reduce( ( a , h ) => a + h + this.GAP , 0 );
    const svg = Charts.svg( W , H , pal );
    if ( fig.name ) Charts.text( svg , this.GAP , 22 , fig.name , { "font-size": 15 , "font-weight": 600 , fill: pal.text } );
    let y = top;
    rows.forEach( ( row , r ) => {
      row.forEach( ( panel , c ) => {
        panel.setAttribute( "x" , this.GAP + c * ( this.PANEL_WIDTH + this.GAP ) );
        panel.setAttribute( "y" , y );
        panel.removeAttribute( "class" );
        panel.removeAttribute( "role" );
        svg.appendChild( panel );
      } );
      y += rowHeights[ r ] + this.GAP;
    } );
    if ( width ) {
      svg.style.width = "100%";
      svg.style.height = "auto";
    }
    return svg;
  },

  filename( fig ) {
    return "figure-" + ( fig.name || fig.id );
  },

  // Every saved figure with a panel to draw, as the report and the server's
  // figure copies list them: { name , make(light) }.
  all( doc ) {
    return doc.figures.filter( ( fig ) => this.panels( doc , fig ).length ).map( ( fig ) => ( {
      name: this.filename( fig ) , make: ( light ) => this.svg( doc , fig , light ),
    } ) );
  },

  // -- the screen --------------------------------------------------------------

  render( root ) {
    const doc = Doc.doc;
    root.replaceChildren();
    root.appendChild( Ui.muted( Ui.t( "builder.description" ) ) );
    const fig = this.current();
    const add = Ui.button( Ui.t( "builder.new" ) , "plus-lg" , () => {
      const fresh = Schema.figure( Doc.nextName( "figures" , "builder.default_name" ) );
      Doc.change( Ui.t( "undo.figure_added" ) , ( d ) => d.figures.push( fresh ) );
      this.selected = fresh.id;
      Designer.refresh();
    } , { variant: "btn-outline-primary" , editOnly: true } );
    root.appendChild( Ui.picker( doc.figures.map( ( f ) => ( { id: f.id , name: f.name , meta: String( f.trial_types.length ) } ) ) , this.selected , ( id ) => {
      this.selected = id;
      Designer.refresh();
    } , { unnamed: Ui.t( "builder.unnamed" ) , dropdown: true , add: [ add ].concat( fig ? this.manage( fig ) : [] ) , label: Ui.t( "nav.builder" ) } ) );
    root.appendChild( fig ? this.editor( fig ) : Ui.empty( Ui.t( "builder.none" ) ) );
  },

  manage( fig ) {
    return [
      Ui.button( Ui.t( "ui.duplicate" ) , "files" , () => {
        const copy = JSON.parse( JSON.stringify( fig ) );
        copy.id = Schema.uid( "fig" );
        copy.name = ( fig.name || Ui.t( "builder.unnamed" ) ) + " " + Ui.t( "ui.copy_suffix" );
        Doc.change( Ui.t( "undo.figure_added" ) , ( d ) => d.figures.push( copy ) );
        this.selected = copy.id;
        Designer.refresh();
      } , { editOnly: true } ),
      Ui.button( Ui.t( "ui.delete" ) , "trash" , () => {
        Doc.change( Ui.t( "undo.figure_deleted" ) , ( d ) => { d.figures = d.figures.filter( ( f ) => f.id !== fig.id ); } , { toast: true } );
      } , { editOnly: true } ),
    ];
  },

  editor( fig ) {
    const doc = Doc.doc;
    const box = Dom.el( "div" );
    const changed = Ui.t( "undo.figure_changed" );

    const options = Dom.el( "div" , { class: "d-flex flex-wrap gap-3 mt-2" , children: [
      Ui.check( fig.one_trial , Ui.t( "builder.one_trial" ) , ( v ) => this.edit( changed , ( f ) => { f.one_trial = v; } ) , { key: "fig.onetrial" } ),
      Ui.check( fig.trim_lead_in , Ui.t( "builder.trim_lead_in" ) , ( v ) => this.edit( changed , ( f ) => { f.trim_lead_in = v; } ) , { key: "fig.trim" } ),
      Ui.check( fig.same_scale , Ui.t( "builder.same_scale" ) , ( v ) => this.edit( changed , ( f ) => { f.same_scale = v; } ) , { key: "fig.scale" } ),
      Ui.check( fig.color_key , Ui.t( "builder.color_key" ) , ( v ) => this.edit( changed , ( f ) => { f.color_key = v; } ) , { key: "fig.colorkey" } ),
      Ui.check( fig.notes , Ui.t( "builder.notes" ) , ( v ) => this.edit( changed , ( f ) => { f.notes = v; } ) , { key: "fig.notes" } ),
      Ui.check( fig.show_calc , Ui.t( "builder.show_calc" ) , ( v ) => this.edit( changed , ( f ) => { f.show_calc = v; } ) , { key: "fig.calc" } ),
      Ui.check( fig.show_jitter , Ui.t( "builder.show_jitter" ) , ( v ) => this.edit( changed , ( f ) => { f.show_jitter = v; } ) , { key: "fig.jitter" } ),
    ] } );
    box.appendChild( Ui.section( Ui.t( "builder.section_figure" ) , [
      Ui.row( [
        Ui.field( "builder.name" , Ui.text( fig.name , ( v ) => this.edit( Ui.t( "undo.figure_renamed" ) , ( f ) => { f.name = v.trim(); } ) , { key: "fig.name" } ) , { col: "col-md-6" , help: Ui.t( "builder.name_help" ) } ),
        Ui.field( "builder.columns" , Ui.select( fig.columns , [ 1 , 2 , 3 , 4 ].map( ( n ) => [ String( n ) , String( n ) ] ) , ( v ) => this.edit( changed , ( f ) => { f.columns = Number( v ); } ) , { key: "fig.columns" } ) , { col: "col-md-2" } ),
      ] ),
      options,
      Ui.muted( Ui.t( "builder.trim_help" ) , "mt-2 mb-0" ),
    ] ) );

    box.appendChild( Ui.section( Ui.t( "builder.section_types" ) + " (" + fig.trial_types.length + ")" , this.typeList( fig ) , { help: Ui.t( "builder.types_help" ) } ) );

    const panels = this.panels( doc , fig );
    const preview = panels.length
      ? Charts.figure( ( light , width ) => this.svg( Doc.doc , this.current() || fig , light , width ) , this.filename( fig ) )
      : Ui.empty( Ui.t( "builder.no_types" ) );
    box.appendChild( Ui.section( Ui.t( "builder.section_preview" ) , [ preview ] ) );
    return box;
  },

  // The figure's trial types first, in panel order (up, down, untick to
  // remove), then the rest, ticked to add at the end.
  typeList( fig ) {
    const doc = Doc.doc;
    const changed = Ui.t( "undo.figure_changed" );
    const list = Dom.el( "div" , { class: "list-group builder-types" } );
    const row = ( tt , picked , index ) => {
      const item = Dom.el( "div" , { class: "list-group-item d-flex align-items-center gap-2" } );
      const ok = this.chartable( tt );
      const check = Ui.check( picked , tt.name || Ui.t( "trials.unnamed" ) , ( v ) => this.edit( changed , ( f ) => {
        f.trial_types = v ? f.trial_types.concat( [ tt.id ] ) : f.trial_types.filter( ( id ) => id !== tt.id );
      } ) , { key: "fig.tt." + tt.id , class: "flex-grow-1 mb-0" } );
      if ( !ok && !picked ) check.querySelector( "input" ).disabled = true;
      const swatch = Dom.el( "span" , { class: "swatch" } );
      swatch.style.background = tt.color;
      item.appendChild( swatch );
      item.appendChild( check );
      if ( !ok ) item.appendChild( Dom.el( "small" , { class: "text-body-secondary" , text: Ui.t( "builder.not_modelled" ) } ) );
      else item.appendChild( Dom.el( "small" , { class: "picker-meta" , text: Timing.clock( Timing.trial( doc , tt ).mean ) } ) );
      if ( picked && !Ui.readOnly() ) {
        item.appendChild( Ui.icon( "arrow-up" , Ui.t( "ui.move_up" ) , () => this.edit( changed , ( f ) => Ui.move( f.trial_types , index , -1 ) ) , { disabled: index === 0 } ) );
        item.appendChild( Ui.icon( "arrow-down" , Ui.t( "ui.move_down" ) , () => this.edit( changed , ( f ) => Ui.move( f.trial_types , index , 1 ) ) , { disabled: index === fig.trial_types.length - 1 } ) );
      }
      return item;
    };
    fig.trial_types.forEach( ( id , index ) => {
      const tt = doc.trial_types.find( ( t ) => t.id === id );
      if ( tt ) list.appendChild( row( tt , true , index ) );
    } );
    doc.trial_types.filter( ( tt ) => !fig.trial_types.includes( tt.id ) ).forEach( ( tt ) => list.appendChild( row( tt , false , -1 ) ) );
    if ( !doc.trial_types.length ) return Ui.empty( Ui.t( "builder.no_trial_types" ) );
    return list;
  },
};
