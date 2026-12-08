// The Order screen: every visit a participant makes, one row per visit, in
// the order they make it (doc.order, a session id per visit).
//
// A session is a fixed list of steps, so a design whose visits differ only in
// what rotates in (a localizer every 5th visit, a control every 3rd) needs one
// session per combination, each with a count. The counts alone say how many
// of each, not in which order; this list says both. While it holds anything,
// Schema.normalise makes each session's count the number of times it appears
// here, and Days.autofill books the visits in this order.
//
// Rows are moved by dragging (native drag and drop), by the up and down
// buttons, or by typing a new visit number. "Highlight" picks one session and
// dims the rest, so its place in the sequence shows at a glance; rows are
// never hidden, so a drag always lands where it looks like it will.
const Order = {
  name: "order",
  highlight: "",
  // The visit being dragged, by its index.
  dragging: -1,

  edit( label , fn ) {
    Doc.change( label , ( d ) => fn( d.order , d ) );
  },

  sessionName( session ) {
    return session ? ( session.name || Ui.t( "sessions.unnamed" ) ) : Ui.t( "days.no_session" );
  },

  // A session's run names in console order, consecutive repeats collapsed
  // ("Q-run A, Q-run A" -> "Q-run A ×2"). Read from the outline Days.estimate
  // keeps on the session; with none yet, worked out from its steps.
  runNames( doc , session ) {
    if ( !session ) return "";
    const outline = session.estimate && session.estimate.outline;
    const names = outline && outline.length
      ? outline.filter( ( o ) => o.kind === "run" ).map( ( o ) => o.name )
      : Timing.items( doc , session ).filter( ( item ) => item.kind === "run" ).map( ( item ) => ( item.run ? item.run.name : "" ) );
    const groups = [];
    names.forEach( ( name ) => {
      const label = name || Ui.t( "runs.unnamed" );
      const last = groups[ groups.length - 1 ];
      if ( last && last.label === label ) last.n += 1;
      else groups.push( { label: label , n: 1 } );
    } );
    return groups.map( ( g ) => ( g.n > 1 ? g.label + " ×" + g.n : g.label ) ).join( ", " );
  },

  // Put each session's run list on the matching options of a select, as a
  // tooltip (Ui.select builds options without titles).
  titleOptions( doc , select ) {
    Array.from( select.options ).forEach( ( node ) => {
      const text = this.runNames( doc , doc.sessions.find( ( s ) => s.id === node.value ) );
      if ( text ) node.title = text;
    } );
  },

  // Each session's length in minutes, worked out from its steps now rather
  // than read from session.estimate, which is only written on a change.
  lengths( doc ) {
    return new Map( doc.sessions.map( ( s ) => [ s.id , Timing.session( doc , s ).seconds.mean / 60 ] ) );
  },

  hours( minutes ) {
    return ( Math.round( minutes / 6 ) / 10 ).toFixed( 1 );
  },

  render( root ) {
    const doc = Doc.doc;
    root.replaceChildren();
    root.appendChild( Ui.muted( Ui.t( "order.description" ) ) );
    if ( !doc.sessions.length ) {
      root.appendChild( Ui.empty( Ui.t( "order.no_sessions" ) ) );
      return;
    }
    if ( !doc.sessions.some( ( s ) => s.id === this.highlight ) ) this.highlight = "";
    root.appendChild( this.toolbar( doc ) );
    if ( !doc.order.length ) {
      root.appendChild( Ui.empty( Ui.t( "order.empty" ) ) );
      root.appendChild( Ui.muted( Ui.t( "order.build_help" ) ) );
      return;
    }
    root.appendChild( this.table( doc ) );
    root.appendChild( this.adder( doc ) );
  },

  toolbar( doc ) {
    const bar = Dom.el( "div" , { class: "d-flex flex-wrap align-items-center gap-2 mb-3" } );
    const byId = new Map( doc.sessions.map( ( s ) => [ s.id , s ] ) );
    if ( doc.order.length ) {
      const length = this.lengths( doc );
      const minutes = doc.order.reduce( ( sum , id ) => sum + ( length.get( id ) || 0 ) , 0 );
      bar.appendChild( Dom.el( "span" , { class: "fw-semibold me-2" , text: Ui.t( "order.summary" ).replace( "{n}" , doc.order.length ).replace( "{hours}" , this.hours( minutes ) ) } ) );
      const options = [ [ "" , Ui.t( "order.filter_all" ) ] ].concat( doc.sessions.filter( ( s ) => doc.order.includes( s.id ) ).map( ( s ) => [ s.id , this.sessionName( s ) ] ) );
      const pick = Dom.el( "select" , { class: "form-select form-select-sm w-auto order-highlight" , attrs: { "aria-label": Ui.t( "order.filter" ) , "data-key": "order.highlight" } } );
      options.forEach( ( option ) => {
        const node = Dom.el( "option" , { text: option[ 1 ] } );
        node.value = option[ 0 ];
        pick.appendChild( node );
      } );
      pick.value = this.highlight;
      this.titleOptions( doc , pick );
      pick.addEventListener( "change" , () => { this.highlight = pick.value; Designer.refresh(); } );
      bar.appendChild( Dom.el( "label" , { class: "small text-body-secondary" , text: Ui.t( "order.filter" ) } ) );
      bar.appendChild( pick );
    }
    const spacer = Dom.el( "span" , { class: "me-auto" } );
    bar.appendChild( spacer );
    bar.appendChild( Ui.button( Ui.t( doc.order.length ? "order.rebuild" : "order.build" ) , "list-ol" , () => this.build() , { variant: doc.order.length ? "btn-outline-secondary" : "btn-outline-primary" , small: true , editOnly: true , title: Ui.t( "order.build_help" ) } ) );
    if ( doc.order.length ) {
      bar.appendChild( Ui.button( Ui.t( "order.clear" ) , "x-lg" , () => this.clear() , { variant: "btn-outline-danger" , small: true , editOnly: true } ) );
    }
    if ( this.highlight ) {
      const visits = [];
      doc.order.forEach( ( id , i ) => { if ( id === this.highlight ) visits.push( i + 1 ); } );
      const line = Ui.t( "order.filter_visits" ).replace( "{name}" , () => this.sessionName( byId.get( this.highlight ) ) ).replace( "{visits}" , visits.join( ", " ) );
      return Dom.el( "div" , { children: [ bar , Ui.muted( line , "mb-2" ) ] } );
    }
    return bar;
  },

  async build() {
    const doc = Doc.doc;
    if ( doc.order.length && !await Dom.confirm( Ui.t( "order.rebuild_confirm" ).replace( "{n}" , doc.order.length ) ) ) return;
    this.edit( Ui.t( "undo.order_built" ) , ( order , d ) => {
      order.splice( 0 , order.length , ...[].concat( ...d.sessions.map( ( s ) => Array( s.count ).fill( s.id ) ) ) );
    } );
  },

  async clear() {
    if ( !await Dom.confirm( Ui.t( "order.clear_confirm" ) ) ) return;
    this.edit( Ui.t( "undo.order_cleared" ) , ( order ) => { order.splice( 0 , order.length ); } );
  },

  // Take the visit at from out and put it in at to (both indexes).
  move( from , to ) {
    const order = Doc.doc.order;
    if ( from === to || from < 0 || from >= order.length || to < 0 || to >= order.length ) return;
    this.edit( Ui.t( "undo.order_changed" ) , ( list ) => {
      const [ id ] = list.splice( from , 1 );
      list.splice( to , 0 , id );
    } );
  },

  table( doc ) {
    const length = this.lengths( doc );
    const choices = doc.sessions.map( ( s ) => [ s.id , this.sessionName( s ) ] );
    const editable = !Ui.readOnly();
    const head = Dom.el( "thead" , { children: [ Dom.el( "tr" , { children: [
      Dom.el( "th" , { class: "order-handle-col" , attrs: { scope: "col" } } ),
      Dom.el( "th" , { class: "text-end" , text: Ui.t( "order.col_visit" ) , attrs: { scope: "col" } } ),
      Dom.el( "th" , { text: Ui.t( "order.col_session" ) , attrs: { scope: "col" } } ),
      Dom.el( "th" , { class: "text-end text-nowrap" , text: Ui.t( "order.col_length" ) , attrs: { scope: "col" } } ),
      Dom.el( "th" , { class: "text-end text-nowrap" , text: Ui.t( "order.col_starts" ) , attrs: { scope: "col" } } ),
      Dom.el( "th" , { attrs: { scope: "col" } } ),
    ] } ) ] } );
    const body = Dom.el( "tbody" );
    let before = 0;
    doc.order.forEach( ( id , index ) => {
      const minutes = length.get( id ) || 0;
      const row = Dom.el( "tr" , { attrs: { "data-visit": String( index ) } } );
      if ( this.highlight ) row.classList.add( id === this.highlight ? "table-primary" : "opacity-50" );
      const handle = Dom.el( "td" , { class: "order-handle text-body-secondary" , attrs: { title: Ui.t( "order.drag" ) } , children: editable ? [ Dom.el( "i" , { class: "bi bi-grip-vertical" , attrs: { "aria-hidden": "true" } } ) ] : [] } );
      const visit = Ui.number( index + 1 , ( v ) => this.move( index , Math.min( doc.order.length , Math.max( 1 , Math.round( v ) ) ) - 1 ) , { small: true , min: 1 , max: doc.order.length , step: 1 , key: "order.visit." + index } );
      visit.classList.add( "order-visit" );
      visit.setAttribute( "aria-label" , Ui.t( "order.move_to" ) );
      visit.title = Ui.t( "order.move_to" );
      const pick = Ui.select( id , choices , ( value ) => this.edit( Ui.t( "undo.order_changed" ) , ( list ) => { list[ index ] = value; } ) , { small: true , key: "order.session." + index } );
      pick.setAttribute( "aria-label" , Ui.t( "order.col_session" ) );
      const session = doc.sessions.find( ( s ) => s.id === id );
      const runs = this.runNames( doc , session );
      const cell = Dom.el( "td" , { children: [ pick ] } );
      if ( runs ) {
        cell.appendChild( Dom.el( "div" , { class: "small text-body-secondary mt-1" , text: runs } ) );
        row.title = runs;
      }
      const actions = Dom.el( "td" , { class: "text-end text-nowrap" } );
      if ( editable ) {
        actions.appendChild( Ui.icon( "arrow-up" , Ui.t( "order.up" ) , () => this.move( index , index - 1 ) , { disabled: index === 0 } ) );
        actions.appendChild( Ui.icon( "arrow-down" , Ui.t( "order.down" ) , () => this.move( index , index + 1 ) , { class: "ms-1" , disabled: index === doc.order.length - 1 } ) );
        actions.appendChild( Ui.icon( "files" , Ui.t( "order.duplicate" ) , () => this.edit( Ui.t( "undo.order_changed" ) , ( list ) => { list.splice( index + 1 , 0 , id ); } ) , { class: "ms-1" } ) );
        actions.appendChild( Ui.icon( "trash" , Ui.t( "order.remove" ) , () => this.edit( Ui.t( "undo.order_changed" ) , ( list ) => { list.splice( index , 1 ); } ) , { class: "ms-1" , variant: "btn-outline-danger" } ) );
      }
      row.appendChild( handle );
      row.appendChild( Dom.el( "td" , { class: "text-end" , children: [ visit ] } ) );
      row.appendChild( cell );
      row.appendChild( Dom.el( "td" , { class: "text-end text-nowrap" , text: Ui.t( "order.minutes" ).replace( "{n}" , Math.round( minutes ) ) } ) );
      row.appendChild( Dom.el( "td" , { class: "text-end text-nowrap text-body-secondary" , text: Ui.t( "order.hours" ).replace( "{n}" , this.hours( before ) ) } ) );
      row.appendChild( actions );
      if ( editable ) this.draggable( row , handle , index );
      body.appendChild( row );
      before += minutes;
    } );
    const table = Dom.el( "table" , { class: "table table-sm align-middle order-table" , children: [ head , body ] } );
    return Dom.el( "div" , { class: "table-responsive" , children: [ table ] } );
  },

  // Native drag and drop, started from the handle only, so the fields in the
  // row still select text normally. A drop puts the dragged visit where the
  // row it lands on was.
  draggable( row , handle , index ) {
    handle.addEventListener( "mousedown" , () => { row.draggable = true; } );
    row.addEventListener( "dragstart" , ( event ) => {
      this.dragging = index;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData( "text/plain" , String( index ) );
      row.classList.add( "opacity-25" );
    } );
    row.addEventListener( "dragend" , () => {
      row.draggable = false;
      row.classList.remove( "opacity-25" );
      this.dragging = -1;
      document.querySelectorAll( ".order-drop-above,.order-drop-below" ).forEach( ( r ) => r.classList.remove( "order-drop-above" , "order-drop-below" ) );
    } );
    row.addEventListener( "dragover" , ( event ) => {
      if ( this.dragging < 0 ) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      row.classList.toggle( "order-drop-above" , index < this.dragging );
      row.classList.toggle( "order-drop-below" , index > this.dragging );
    } );
    row.addEventListener( "dragleave" , () => row.classList.remove( "order-drop-above" , "order-drop-below" ) );
    row.addEventListener( "drop" , ( event ) => {
      event.preventDefault();
      const from = this.dragging;
      this.dragging = -1;
      if ( from >= 0 ) this.move( from , index );
    } );
  },

  // A row under the table to add a visit at the end.
  adder( doc ) {
    if ( Ui.readOnly() ) return Dom.el( "div" );
    const choices = doc.sessions.map( ( s ) => [ s.id , this.sessionName( s ) ] );
    let wanted = this.highlight || doc.sessions[ 0 ].id;
    const pick = Ui.select( wanted , choices , ( value ) => { wanted = value; } , { small: true , key: "order.add_session" } );
    pick.classList.add( "w-auto" );
    pick.setAttribute( "aria-label" , Ui.t( "order.add_session" ) );
    this.titleOptions( doc , pick );
    const add = Ui.button( Ui.t( "order.add" ) , "plus-lg" , () => this.edit( Ui.t( "undo.order_changed" ) , ( list ) => { list.push( wanted ); } ) , { variant: "btn-outline-primary" , small: true } );
    return Dom.el( "div" , { class: "d-flex flex-wrap gap-2 align-items-center" , children: [ pick , add ] } );
  },
};
