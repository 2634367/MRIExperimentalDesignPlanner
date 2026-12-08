// The Outline screen: the whole design as one tree, read-only, so what sits
// inside what can be seen at a glance:
//
//   Visit › Session › (Step group ›) Run › Block › Trial type
//
// "As designed" shows each session once, with its count, and every run and
// trial type wherever it is used (so a shared run shows under each session
// that has it, marked with how many places use it). "One participant" shows
// the visits one participant makes, in order, each with its runs in the
// order that visit plays them and the ses-/run- labels the results get.
// Every name opens that thing's own screen; nothing is edited here.
const Outline = {
  name: "outline",
  mode: "design",

  render( root ) {
    const doc = Doc.doc;
    root.replaceChildren();
    root.appendChild( Ui.muted( Ui.t( "outline.description" ) ) );
    const modes = Dom.el( "div" , { class: "btn-group btn-group-sm mb-3" , attrs: { role: "group" , "aria-label": Ui.t( "outline.mode" ) } } );
    [ "design" , "participant" ].forEach( ( mode ) => {
      const button = Ui.button( Ui.t( "outline.mode_" + mode ) , mode === "design" ? "diagram-3" : "person" , () => {
        this.mode = mode;
        Designer.refresh();
      } , { variant: this.mode === mode ? "btn-primary" : "btn-outline-primary" } );
      button.setAttribute( "aria-pressed" , String( this.mode === mode ) );
      modes.appendChild( button );
    } );
    root.appendChild( modes );
    root.appendChild( this.mode === "participant" ? this.participant( doc ) : this.design( doc ) );
  },

  // How many places use each run, trial type and step group, for the
  // "used in N places" mark on shared things.
  uses( doc ) {
    const count = new Map();
    const bump = ( id ) => count.set( id , ( count.get( id ) || 0 ) + 1 );
    doc.sessions.concat( doc.step_groups ).forEach( ( holder ) => holder.steps.forEach( ( st ) => {
      if ( st.kind === "run" ) bump( st.run );
      if ( st.kind === "group" ) bump( st.group );
    } ) );
    doc.runs.forEach( ( run ) => {
      const seen = new Set();
      run.blocks.forEach( ( b ) => b.mix.forEach( ( m ) => seen.add( m.trial_type ) ) );
      seen.forEach( bump );
    } );
    return count;
  },

  // One line of the tree: an icon, a name that opens its screen (if open is
  // given), and muted details; children fold under it.
  node( icon , name , open , details , children , options ) {
    const settings = options || {};
    const line = Dom.el( "div" , { class: "outline-line" } );
    line.appendChild( Dom.el( "i" , { class: "bi bi-" + icon + " outline-icon" , attrs: { "aria-hidden": "true" } } ) );
    if ( settings.color ) {
      const swatch = Dom.el( "span" , { class: "swatch" } );
      swatch.style.background = settings.color;
      line.appendChild( swatch );
    }
    if ( settings.label ) line.appendChild( Dom.el( "span" , { class: "outline-label" , text: settings.label } ) );
    if ( open ) {
      const link = Dom.el( "a" , { class: "outline-name" , attrs: { href: "#" } , text: name } );
      link.addEventListener( "click" , ( event ) => {
        event.preventDefault();
        open();
      } );
      line.appendChild( link );
    } else {
      line.appendChild( Dom.el( "span" , { class: "outline-name" , text: name } ) );
    }
    ( details || [] ).filter( Boolean ).forEach( ( d ) => line.appendChild( Dom.el( "span" , { class: "outline-meta" , text: d } ) ) );
    if ( settings.shared > 1 ) line.appendChild( Dom.badge( Ui.t( "outline.shared" ).replace( "{n}" , settings.shared ) , "secondary" ) );
    const item = Dom.el( "li" , { children: [ line ] } );
    const kids = ( children || [] ).filter( Boolean );
    if ( kids.length ) {
      const details = Dom.el( "details" , { class: "outline-fold" } );
      if ( settings.open ) details.open = true;
      const summary = Dom.el( "summary" , { children: [ line ] } );
      details.appendChild( summary );
      details.appendChild( Dom.el( "ul" , { class: "outline-tree" , children: kids } ) );
      item.replaceChildren( details );
    }
    return item;
  },

  // Opens a thing on its own screen.
  go( screen , id ) {
    const target = Designer.screens[ screen ];
    if ( target && target.focus ) target.focus( id );
    else if ( target ) target.selected = id;
    Nav.go( Nav.url( screen , id ) );
  },

  // Opens a step group on the Sessions screen.
  goGroup( id ) {
    Sessions.group = id;
    Nav.go( Nav.url( "sessions" ) );
  },

  // A run with its blocks and, under each block, its trial types.
  runNode( doc , run , uses , details ) {
    if ( !run ) return this.node( "exclamation-triangle" , Ui.t( "sessions.missing_run" ) , null , [] , [] );
    const info = Timing.run( doc , run );
    const blocks = run.blocks.map( ( block , i ) => this.node( "bricks" , block.name || Ui.t( "outline.block" ).replace( "{n}" , i + 1 ) , null ,
      [ block.repeat > 1 ? "×" + block.repeat : "" , Ui.t( "outline.block_order_" + block.order ) ] ,
      block.mix.map( ( m ) => {
        const tt = doc.trial_types.find( ( x ) => x.id === m.trial_type );
        if ( !tt ) return this.node( "exclamation-triangle" , Ui.t( "outline.missing_trial" ) , null , [] , [] );
        return this.node( "card-text" , tt.name || Ui.t( "trials.unnamed" ) , () => this.go( "trials" , tt.id ) , [ "×" + m.count , this.where( "trial_types" , tt ) ] , [] , { color: tt.color , shared: uses.get( tt.id ) } );
      } ) ) );
    return this.node( "film" , run.name || Ui.t( "runs.unnamed" ) , () => this.go( "runs" , run.id ) ,
      ( details || [] ).concat( [ Timing.clock( info.total.mean ) , Ui.t( "outline.trials" ).replace( "{n}" , info.trials ) , run.block_order !== "listed" ? Ui.t( "runs.block_order_" + run.block_order ) : "" , this.where( "runs" , run ) ] ) ,
      blocks , { shared: uses.get( run.id ) } );
  },

  // The folder a thing is filed in, as "Aim 1 › Semantic", or nothing.
  where( library , item ) {
    if ( !item.folder ) return "";
    const folders = Doc.doc[ Schema.FOLDERS[ library ].key ];
    const byId = new Map( folders.map( ( f ) => [ f.id , f ] ) );
    const path = [];
    for ( let f = byId.get( item.folder ) ; f ; f = byId.get( f.parent ) ) path.unshift( f.name || Ui.t( "folders.unnamed" ) );
    return path.length ? Ui.t( "outline.in_folder" ).replace( "{path}" , path.join( " › " ) ) : "";
  },

  // A scan or break step as a leaf.
  stepNode( step ) {
    const icon = step.kind === "scan" ? "camera" : "cup-hot";
    const minutes = step.card && step.card.seconds > 0 ? step.card.seconds / 60 : step.minutes;
    return this.node( icon , step.name || Ui.t( "sessions.kind_" + step.kind ) , null , [ Timing.clock( minutes * 60 * ( step.repeat || 1 ) ) , step.repeat > 1 ? "×" + step.repeat : "" ] , [] , { label: Ui.t( "sessions.kind_" + step.kind ) } );
  },

  // A session's own steps (groups opened up) as tree nodes.
  stepNodes( doc , steps , uses ) {
    return steps.filter( ( st ) => st.enabled !== false ).map( ( st ) => {
      if ( st.kind === "run" ) return this.runNode( doc , doc.runs.find( ( r ) => r.id === st.run ) , uses , st.repeat > 1 ? [ "×" + st.repeat ] : [] );
      if ( st.kind !== "group" ) return this.stepNode( st );
      const group = doc.step_groups.find( ( g ) => g.id === st.group );
      if ( !group ) return this.node( "exclamation-triangle" , Ui.t( "sessions.missing_group" ) , null , [] , [] );
      return this.node( "collection" , group.name || Ui.t( "sessions.unnamed_group" ) , () => this.goGroup( group.id ) , [ Timing.clock( Timing.groupSeconds( doc , group.id ) * ( st.repeat || 1 ) ) , st.repeat > 1 ? "×" + st.repeat : "" ] , this.stepNodes( doc , group.steps , uses ) , { label: Ui.t( "sessions.kind_group" ) , shared: uses.get( group.id ) } );
    } );
  },

  // Every session with what it holds, then whatever no session uses.
  design( doc ) {
    const uses = this.uses( doc );
    const visits = Compile.visitSequence( doc , "" ).length;
    const top = Dom.el( "ul" , { class: "outline-tree outline-root" } );
    const sessions = doc.sessions.map( ( s ) => {
      const info = Timing.session( doc , s );
      return this.node( "calendar3" , s.name || Ui.t( "sessions.unnamed" ) , () => this.go( "sessions" , s.id ) ,
        [ Ui.t( "outline.visits" ).replace( "{n}" , s.count ) , Timing.clock( info.seconds.mean ) , Ui.t( "outline.runs" ).replace( "{n}" , info.runs ) , s.run_order !== "listed" ? Ui.t( "sessions.run_order_" + s.run_order ) : "" , this.where( "sessions" , s ) ] ,
        this.stepNodes( doc , s.steps , uses ) );
    } );
    top.appendChild( this.node( "person-walking" , Ui.t( "outline.study" ) , null , [ Ui.t( "outline.visits" ).replace( "{n}" , visits ) , Ui.t( "outline.participants" ).replace( "{n}" , doc.budget.participants ) ] , sessions , { open: true } ) );
    // Things defined but used nowhere, so they are not lost from view.
    const unusedRuns = doc.runs.filter( ( r ) => !uses.get( r.id ) );
    const unusedTypes = doc.trial_types.filter( ( t ) => !uses.get( t.id ) );
    const unusedGroups = doc.step_groups.filter( ( g ) => !uses.get( g.id ) );
    if ( unusedRuns.length || unusedTypes.length || unusedGroups.length ) {
      const kids = unusedGroups.map( ( g ) => this.node( "collection" , g.name || Ui.t( "sessions.unnamed_group" ) , () => this.goGroup( g.id ) , [] , [] , { label: Ui.t( "sessions.kind_group" ) } ) )
        .concat( unusedRuns.map( ( r ) => this.runNode( doc , r , uses ) ) )
        .concat( unusedTypes.map( ( t ) => this.node( "card-text" , t.name || Ui.t( "trials.unnamed" ) , () => this.go( "trials" , t.id ) , [ this.where( "trial_types" , t ) ] , [] , { color: t.color } ) ) );
      top.appendChild( this.node( "inbox" , Ui.t( "outline.unused" ) , null , [ String( kids.length ) ] , kids ) );
    }
    return top;
  },

  // One participant's visits in order, each with its runs as that visit
  // plays them (run order drawn from the seed, as Compile.study does), and
  // the labels the results will carry.
  participant( doc ) {
    const box = Dom.el( "div" );
    const options = Draw.options();
    box.appendChild( Ui.muted( Ui.t( "outline.participant_note" ).replace( "{who}" , options.participant || Ui.t( "outline.nobody" ) ).replace( "{seed}" , options.seed ) , "mb-2" ) );
    const uses = this.uses( doc );
    const top = Dom.el( "ul" , { class: "outline-tree outline-root" } );
    Compile.visitRuns( doc , options ).forEach( ( v ) => {
      const ses = "ses-" + String( v.visit ).padStart( 2 , "0" );
      const runs = v.runs.map( ( run , i ) => this.runNode( doc , run , uses , [ ses + "_run-" + String( i + 1 ).padStart( 2 , "0" ) ] ) );
      top.appendChild( this.node( "calendar3" , v.session.name || Ui.t( "sessions.unnamed" ) , () => this.go( "sessions" , v.session.id ) , [ Ui.t( "outline.runs" ).replace( "{n}" , runs.length ) ] , runs , { label: ses } ) );
    } );
    if ( !top.children.length ) box.appendChild( Ui.empty( Ui.t( "outline.no_visits" ) ) );
    box.appendChild( top );
    return box;
  },
};
