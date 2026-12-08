// The Sessions screen. A session is one visit to the scanner: a list of
// steps -- runs, other scans (a T1, a field map: just their minutes), and
// breaks or setup time. Its count is how many of these each participant
// does; Overview multiplies that out against the hours you have.
//
// Running a session plays all of its runs in order, drawn together, so
// prompt items are not repeated within the session.
const Sessions = {
  name: "sessions",
  selected: null,

  current() {
    const all = Doc.doc.sessions;
    if ( !all.some( ( s ) => s.id === this.selected ) ) this.selected = all.length ? all[ 0 ].id : null;
    return all.find( ( s ) => s.id === this.selected ) || null;
  },

  focus( id ) {
    this.selected = id;
  },

  // What the address names an item by (Nav.url): its name.
  items() {
    return Doc.doc.sessions;
  },

  edit( label , fn , options ) {
    const id = this.selected;
    Doc.change( label , ( d ) => {
      const session = d.sessions.find( ( s ) => s.id === id );
      if ( session ) fn( session , d );
    } , options );
  },

  render( root ) {
    const doc = Doc.doc;
    root.replaceChildren();
    root.appendChild( Ui.muted( Ui.t( "sessions.description" ) ) );
    const session = this.current();
    // A new session goes in the folder of the one picked, or the one given.
    const add = Ui.button( Ui.t( "sessions.new" ) , "plus-lg" , () => this.addSession( session ? session.folder : "" ) , { variant: "btn-outline-primary" , small: true , editOnly: true } );
    const folder = Ui.button( Ui.t( "sessions.new_folder" ) , "folder-plus" , () => this.addFolder() , { small: true , editOnly: true } );
    root.appendChild( doc.session_folders.length ? this.folders( add , folder ) : this.chips( doc.sessions , Dom.el( "span" , { class: "d-inline-flex gap-2" , children: [ add , folder ] } ) ) );
    root.appendChild( session ? this.editor( session ) : Ui.empty( Ui.t( "sessions.none" ) ) );
  },

  addSession( folder ) {
    const doc = Doc.doc;
    const fresh = Schema.session( Doc.nextName( "sessions" , "sessions.default_name" ) , doc.runs.length ? doc.runs[ 0 ].id : "" );
    fresh.folder = folder || "";
    Doc.change( Ui.t( "undo.session_added" ) , ( d ) => d.sessions.push( fresh ) );
    this.openPath( fresh.folder );
    this.selected = fresh.id;
    Designer.refresh();
  },

  // A new folder, open, with its name ready to type over, inside parent if
  // given. If session is given, it goes in the folder in the same step.
  addFolder( session , parent ) {
    const fresh = Schema.sessionFolder( Doc.nextName( "session_folders" , "sessions.folder_default_name" ) , parent );
    Doc.change( Ui.t( "undo.folder_added" ) , ( d ) => {
      d.session_folders.push( fresh );
      const s = session && d.sessions.find( ( x ) => x.id === session );
      if ( s ) s.folder = fresh.id;
    } );
    this.openPath( fresh.id );
    Designer.refresh();
    const input = document.querySelector( "[data-key=\"sf." + fresh.id + ".name\"]" );
    if ( input ) {
      input.focus();
      input.select();
    }
  },

  // Whether a folder is open is this browser's choice, per design.
  foldKey( folderId ) {
    return "sessions.folder." + Doc.id + "." + folderId;
  },

  // The folders directly inside parent ("" for the top level), in order.
  subfolders( parent , doc ) {
    return ( doc || Doc.doc ).session_folders.filter( ( f ) => f.parent === ( parent || "" ) );
  },

  // The folder's id and those of every folder inside it, at any depth.
  family( id , doc ) {
    const out = [ id ];
    for ( let i = 0 ; i < out.length ; i += 1 ) this.subfolders( out[ i ] , doc ).forEach( ( f ) => out.push( f.id ) );
    return out;
  },

  // Opens the folder and every folder it sits in, so it can be seen.
  openPath( id ) {
    const byId = new Map( Doc.doc.session_folders.map( ( f ) => [ f.id , f ] ) );
    for ( let f = byId.get( id ) ; f ; f = byId.get( f.parent ) ) Ui.setOpen( this.foldKey( f.id ) , true );
  },

  // Drag and drop between folders. Pointer events rather than HTML drag
  // and drop, so a finger works too. handle starts the drag once the
  // pointer has moved a few pixels (so a plain click still clicks); a copy
  // of ghost follows the pointer; the drop target is the innermost element
  // under the pointer marked data-drop-folder ("" is no folder / the top
  // level), if accepts( id ) allows it; drop( id ) does the move.
  draggable( handle , ghost , accepts , drop ) {
    if ( Doc.readOnly ) return;
    handle.classList.add( "folder-draggable" );
    handle.addEventListener( "pointerdown" , ( down ) => {
      if ( down.button !== 0 || down.target.closest( "input, select, textarea" ) ) return;
      let floating = null;
      let target = null;
      const mark = ( el ) => {
        if ( target === el ) return;
        if ( target ) target.classList.remove( "folder-drop-target" );
        target = el;
        if ( target ) target.classList.add( "folder-drop-target" );
      };
      const move = ( event ) => {
        if ( !floating ) {
          if ( Math.hypot( event.clientX - down.clientX , event.clientY - down.clientY ) < 5 ) return;
          floating = ghost.cloneNode( true );
          floating.classList.add( "folder-drag-ghost" );
          floating.removeAttribute( "id" );
          floating.style.width = ghost.getBoundingClientRect().width + "px";
          document.body.appendChild( floating );
          document.body.classList.add( "folder-dragging" );
          ghost.classList.add( "folder-drag-source" );
        }
        floating.style.left = ( event.clientX + 12 ) + "px";
        floating.style.top = ( event.clientY + 8 ) + "px";
        const under = document.elementFromPoint( event.clientX , event.clientY );
        const zone = under && under.closest( "[data-drop-folder]" );
        mark( zone && accepts( zone.dataset.dropFolder ) ? zone : null );
      };
      const end = ( event ) => {
        document.removeEventListener( "pointermove" , move );
        document.removeEventListener( "pointerup" , end );
        document.removeEventListener( "pointercancel" , end );
        if ( !floating ) return;
        floating.remove();
        document.body.classList.remove( "folder-dragging" );
        ghost.classList.remove( "folder-drag-source" );
        // The click that follows a drag is not a pick.
        const swallow = ( click ) => {
          click.stopPropagation();
          click.preventDefault();
        };
        window.addEventListener( "click" , swallow , { capture: true , once: true } );
        setTimeout( () => window.removeEventListener( "click" , swallow , { capture: true } ) , 0 );
        const zone = target;
        mark( null );
        if ( event.type === "pointerup" && zone ) drop( zone.dataset.dropFolder );
      };
      document.addEventListener( "pointermove" , move );
      document.addEventListener( "pointerup" , end );
      document.addEventListener( "pointercancel" , end );
    } );
  },

  // Puts the session in the folder ("" for none).
  moveSession( id , folder ) {
    Doc.change( Ui.t( "undo.session_moved_folder" ) , ( d ) => {
      const s = d.sessions.find( ( x ) => x.id === id );
      if ( s ) s.folder = folder;
    } );
    if ( folder ) this.openPath( folder );
    Designer.refresh();
  },

  // Puts the folder inside another ("" for the top level).
  nestFolder( id , parent ) {
    this.editFolder( id , Ui.t( "undo.folder_moved" ) , ( f ) => { f.parent = parent; } );
    this.openPath( id );
    Designer.refresh();
  },

  // Sessions as one wrapping row of chips; each chip carries its name for
  // the search box.
  chips( sessions , add , draggable ) {
    const doc = Doc.doc;
    const row = Ui.picker( sessions.map( ( s ) => ( { id: s.id , name: s.name , meta: Timing.clock( Timing.session( doc , s ).seconds.mean ) } ) ) , this.selected , ( id ) => {
      this.selected = id;
      Designer.refresh();
    } , { unnamed: Ui.t( "sessions.unnamed" ) , chips: true , add: add } );
    Array.from( row.querySelectorAll( ".picker-chip" ) ).forEach( ( chip , i ) => {
      const session = sessions[ i ];
      chip.dataset.name = ( session.name || "" ).toLowerCase();
      if ( draggable && !Doc.readOnly ) {
        chip.title = Ui.t( "sessions.drag_session" );
        this.draggable( chip , chip , ( to ) => to !== session.folder , ( to ) => this.moveSession( session.id , to ) );
      }
    } );
    return row;
  },

  // The sessions grouped by folder: a search box and the add buttons, then
  // the folder tree (each folder holding its own folders, then its
  // sessions), then those in no folder. The groups are only for the eye:
  // doc.sessions keeps its order.
  folders( add , newFolder ) {
    const doc = Doc.doc;
    const box = Dom.el( "div" , { class: "session-folders" } );
    const search = Dom.el( "input" , { class: "form-control form-control-sm session-search" , attrs: { type: "search" , placeholder: Ui.t( "sessions.search_placeholder" ) , "aria-label": Ui.t( "sessions.search_placeholder" ) } } );
    search.value = this.query || "";
    const none = Dom.el( "div" , { class: "small text-body-secondary mb-2" , text: Ui.t( "sessions.no_matches" ) } );
    box.appendChild( Dom.el( "div" , { class: "session-folders-bar" , children: [ search , add , newFolder ] } ) );
    const selected = this.current();
    if ( selected && selected.folder ) this.openPath( selected.folder );
    const top = this.subfolders( "" ).map( ( folder ) => this.folderBlock( folder ) );
    // No folder is always there, as the place to drag things out of folders.
    const loose = doc.sessions.filter( ( s ) => !s.folder );
    if ( selected && !selected.folder ) Ui.setOpen( this.foldKey( "" ) , true );
    top.push( this.folderBlock( null , loose ) );
    top.forEach( ( g ) => box.appendChild( g.block ) );
    box.appendChild( none );
    // Typing filters in place, without a repaint, so the box keeps focus. A
    // folder shows while its name, one of its sessions or one of the
    // folders inside it matches, and shows open while there is something
    // typed; a folder whose name matches shows all it holds.
    const show = ( g , q , all ) => {
      const every = all || ( Boolean( q ) && g.name.includes( q ) );
      let shown = 0;
      g.chips.forEach( ( chip ) => {
        chip.hidden = Boolean( q ) && !every && !chip.dataset.name.includes( q );
        if ( !chip.hidden ) shown += 1;
      } );
      g.children.forEach( ( child ) => { if ( show( child , q , every ) ) shown += 1; } );
      g.block.hidden = Boolean( q ) && !shown && !every;
      g.body.hidden = q ? false : !Ui.isOpen( g.key );
      g.toggle.setAttribute( "aria-expanded" , String( !g.body.hidden ) );
      return !g.block.hidden;
    };
    const filter = () => {
      const q = search.value.trim().toLowerCase();
      this.query = search.value;
      let any = false;
      top.forEach( ( g ) => { if ( show( g , q , false ) ) any = true; } );
      none.hidden = !q || any;
    };
    search.addEventListener( "input" , filter );
    filter();
    return box;
  },

  // One folder (or, with folder null, the given sessions in none): a strip
  // with its name, how many sessions it holds (inside its folders too) and
  // its buttons, over the folders inside it and then its own chips.
  folderBlock( folder , loose ) {
    const doc = Doc.doc;
    const key = this.foldKey( folder ? folder.id : "" );
    const inside = folder ? doc.sessions.filter( ( s ) => s.folder === folder.id ) : loose;
    const children = folder ? this.subfolders( folder.id ).map( ( f ) => this.folderBlock( f ) ) : [];
    const body = Dom.el( "div" , { class: "session-folder-body" } );
    children.forEach( ( g ) => body.appendChild( g.block ) );
    const row = inside.length ? this.chips( inside , null , true ) : null;
    if ( row ) body.appendChild( row );
    else if ( !children.length ) body.appendChild( Dom.el( "div" , { class: "small text-body-secondary" , text: Ui.t( folder ? "sessions.folder_empty" : "sessions.no_folder_empty" ) } ) );
    const strip = Dom.el( "div" , { class: "session-folder-head" } );
    const editable = folder && !Doc.readOnly;
    const label = folder ? folder.name || Ui.t( "sessions.folder_unnamed" ) : Ui.t( "sessions.no_folder" );
    const toggle = Ui.folding( key , "" , [ body ] , strip );
    toggle.setAttribute( "aria-label" , label );
    if ( editable ) strip.appendChild( Dom.el( "span" , { class: "folder-grip" , attrs: { title: Ui.t( "sessions.drag_folder" ) , "aria-hidden": "true" } , children: [ Dom.el( "i" , { class: "bi bi-grip-vertical" } ) ] } ) );
    strip.appendChild( toggle );
    strip.appendChild( Dom.el( "i" , { class: "bi bi-folder2" + ( folder ? "" : "-open" ) + " text-body-secondary" , attrs: { "aria-hidden": "true" } } ) );
    if ( !editable ) strip.appendChild( Dom.el( "span" , { class: "fw-semibold" , text: label } ) );
    if ( editable ) {
      const name = Ui.text( folder.name , ( v ) => this.editFolder( folder.id , Ui.t( "undo.folder_renamed" ) , ( f ) => { f.name = v.trim(); } ) , { key: "sf." + folder.id + ".name" , placeholder: Ui.t( "sessions.folder_unnamed" ) } );
      name.classList.add( "form-control-sm" , "session-folder-name" );
      name.setAttribute( "aria-label" , Ui.t( "sessions.folder_name" ) );
      strip.appendChild( name );
    }
    const family = folder ? new Set( this.family( folder.id ) ) : null;
    const total = folder ? doc.sessions.filter( ( s ) => family.has( s.folder ) ).length : inside.length;
    strip.appendChild( Dom.el( "span" , { class: "small text-body-secondary me-auto" , text: Ui.t( "sessions.folder_count" ).replace( "{n}" , total ) } ) );
    if ( editable ) {
      const siblings = this.subfolders( folder.parent );
      const index = siblings.indexOf( folder );
      strip.appendChild( Dom.el( "div" , { class: "row-actions flex-nowrap" , children: [
        Ui.icon( "plus-lg" , Ui.t( "sessions.add_here" ) , () => this.addSession( folder.id ) ),
        Ui.icon( "folder-plus" , Ui.t( "sessions.add_subfolder" ) , () => this.addFolder( null , folder.id ) ),
        Ui.icon( "arrow-up" , Ui.t( "ui.move_up" ) , () => this.moveFolder( folder.id , -1 ) , { disabled: index === 0 } ),
        Ui.icon( "arrow-down" , Ui.t( "ui.move_down" ) , () => this.moveFolder( folder.id , 1 ) , { disabled: index === siblings.length - 1 } ),
        Ui.icon( "files" , Ui.t( "sessions.duplicate_folder" ) , () => this.duplicateFolder( folder.id ) ),
        Ui.icon( "trash" , Ui.t( "sessions.delete_folder" ) , () => this.deleteFolder( folder.id ) , { variant: "btn-outline-danger" } ),
      ] } ) );
    }
    const block = Dom.el( "div" , { class: "session-folder" , children: [ strip , body ] } );
    block.dataset.dropFolder = folder ? folder.id : "";
    // Dragged by its grip onto another folder, or onto No folder for the top
    // level; never into itself or a folder inside it.
    const grip = strip.querySelector( ".folder-grip" );
    if ( grip ) this.draggable( grip , strip , ( to ) => !family.has( to ) && to !== folder.parent , ( to ) => this.nestFolder( folder.id , to ) );
    return { block: block , body: body , toggle: toggle , key: key , name: label.toLowerCase() , children: children , chips: row ? Array.from( row.querySelectorAll( ".picker-chip" ) ) : [] };
  },

  editFolder( id , label , fn , options ) {
    Doc.change( label , ( d ) => {
      const folder = d.session_folders.find( ( f ) => f.id === id );
      if ( folder ) fn( folder , d );
    } , options );
  },

  // Up or down past the next folder in the same place: the two swap places
  // in doc.session_folders.
  moveFolder( id , delta ) {
    this.editFolder( id , Ui.t( "undo.folder_moved" ) , ( f , d ) => {
      const siblings = this.subfolders( f.parent , d );
      const other = siblings[ siblings.indexOf( f ) + delta ];
      if ( !other ) return;
      const a = d.session_folders.indexOf( f );
      const b = d.session_folders.indexOf( other );
      d.session_folders[ a ] = other;
      d.session_folders[ b ] = f;
    } );
  },

  // A copy of the folder, just after it, holding a copy of each folder and
  // session inside it (new ids, so nothing is shared); the copied sessions
  // go at the end of the sessions, so no session already there changes its
  // place.
  duplicateFolder( id ) {
    const suffix = " " + Ui.t( "ui.copy_suffix" );
    let top = null;
    this.editFolder( id , Ui.t( "undo.folder_added" ) , ( f , d ) => {
      const ids = new Map();
      const copies = this.family( f.id , d ).map( ( fid ) => {
        const source = d.session_folders.find( ( x ) => x.id === fid );
        const copy = fid === f.id
          ? Schema.sessionFolder( ( f.name || Ui.t( "sessions.folder_unnamed" ) ) + suffix , f.parent )
          : Schema.sessionFolder( source.name , ids.get( source.parent ) );
        ids.set( fid , copy.id );
        return copy;
      } );
      d.session_folders.splice( d.session_folders.indexOf( f ) + 1 , 0 , ...copies );
      d.sessions.filter( ( s ) => ids.has( s.folder ) ).forEach( ( s ) => d.sessions.push( this.copySession( s , ids.get( s.folder ) ) ) );
      top = ids.get( f.id );
    } );
    if ( top ) this.openPath( top );
    Designer.refresh();
  },

  // Deleting a folder keeps what it holds: its sessions and the folders
  // inside it move up to the folder it sat in (or out of folders).
  deleteFolder( id ) {
    Doc.change( Ui.t( "undo.folder_deleted" ) , ( d ) => {
      const gone = d.session_folders.find( ( f ) => f.id === id );
      if ( !gone ) return;
      d.session_folders = d.session_folders.filter( ( f ) => f.id !== id );
      d.session_folders.forEach( ( f ) => { if ( f.parent === id ) f.parent = gone.parent; } );
      d.sessions.forEach( ( s ) => { if ( s.folder === id ) s.folder = gone.parent; } );
    } , { toast: true } );
  },

  copySession( session , folder ) {
    const copy = JSON.parse( JSON.stringify( session ) );
    copy.id = Schema.uid( "ses" );
    copy.name = ( session.name || Ui.t( "sessions.unnamed" ) ) + " " + Ui.t( "ui.copy_suffix" );
    copy.steps.forEach( ( st ) => { st.id = Schema.uid( "st" ); } );
    if ( folder != null ) copy.folder = folder;
    return copy;
  },

  // What a scan or break step is: its name, and for a scan the scanner card
  // it uses, whose duration becomes its minutes.
  stepWhat( step , key , editStep ) {
    const name = Ui.text( step.name , ( v ) => editStep( Ui.t( "undo.step_changed" ) , ( st ) => { st.name = v; } ) , { key: key + ".name" , placeholder: Ui.t( "sessions.step_name_" + step.kind ) } );
    if ( step.kind !== "scan" ) return name;
    const take = ( st , card ) => {
      const previous = st.card ? st.card.label : "";
      st.card = card ? Scanners.ref( card ) : null;
      if ( !st.card ) return;
      if ( st.card.seconds > 0 ) st.minutes = Math.round( st.card.seconds / 60 * 100 ) / 100;
      if ( !st.name || st.name === previous || st.name === st.card.id ) st.name = st.card.label;
    };
    const card = Scanners.select( step.card ? step.card.id : "" , Ui.t( "scanners.none_step" ) , ( v ) => editStep( Ui.t( "undo.card_linked" ) , ( st ) => take( st , Scanners.byId( v ) ) ) , { key: key + ".card" } );
    card.setAttribute( "aria-label" , Ui.t( "scanners.step_card" ) );
    const wrap = Dom.el( "div" , { class: "step-scan" , children: [ card , name ] } );
    if ( Scanners.stale( step.card ) ) {
      wrap.appendChild( Ui.button( Ui.t( "scanners.update" ) , "arrow-repeat" , () => editStep( Ui.t( "undo.card_linked" ) , ( st ) => take( st , Scanners.byId( st.card && st.card.id ) ) ) , { small: true , variant: "btn-outline-warning" , editOnly: true , title: Ui.t( "scanners.update_title" ) } ) );
    }
    return wrap;
  },

  // A handle to drag a step to another place. Pointer events rather than
  // HTML drag and drop, so a finger works too; the arrows do the same from
  // the keyboard.
  grip( row , list , session , step ) {
    const grip = Dom.el( "span" , { class: "step-grip" , attrs: { title: Ui.t( "sessions.drag" ) , "aria-hidden": "true" } , children: [ Dom.el( "i" , { class: "bi bi-grip-vertical" } ) ] } );
    grip.addEventListener( "pointerdown" , ( down ) => {
      down.preventDefault();
      grip.setPointerCapture( down.pointerId );
      const rows = Array.from( list.querySelectorAll( ".step-real" ) );
      const from = rows.indexOf( row );
      let before = from;
      const clear = () => rows.forEach( ( r ) => r.classList.remove( "step-drop-before" , "step-drop-after" ) );
      row.classList.add( "step-dragging" );
      const move = ( event ) => {
        const found = rows.findIndex( ( r ) => { const box = r.getBoundingClientRect(); return event.clientY < box.top + box.height / 2; } );
        before = found < 0 ? rows.length : found;
        clear();
        if ( before < rows.length ) rows[ before ].classList.add( "step-drop-before" );
        else rows[ rows.length - 1 ].classList.add( "step-drop-after" );
      };
      const end = ( event ) => {
        grip.removeEventListener( "pointermove" , move );
        grip.removeEventListener( "pointerup" , end );
        grip.removeEventListener( "pointercancel" , end );
        clear();
        row.classList.remove( "step-dragging" );
        const to = before > from ? before - 1 : before;
        if ( event.type === "pointerup" && to !== from ) {
          this.edit( Ui.t( "undo.step_moved" ) , ( s ) => {
            const target = s.steps.find( ( x ) => x.id === step.id );
            s.steps.splice( s.steps.indexOf( target ) , 1 );
            s.steps.splice( to , 0 , target );
          } );
        }
      };
      grip.addEventListener( "pointermove" , move );
      grip.addEventListener( "pointerup" , end );
      grip.addEventListener( "pointercancel" , end );
    } );
    return grip;
  },

  // The session's figure, with a switch for its key and step list. The
  // switch is this browser's choice, so it works on a read-only design too.
  figure( session ) {
    const name = "session-" + ( session.name || session.id );
    const holder = Dom.el( "div" );
    const draw = () => holder.replaceChildren( Charts.figure( ( light , width ) => Figures.session( Doc.doc , session , light , width ) , name ) );
    const input = Dom.el( "input" , { class: "form-check-input" , attrs: { type: "checkbox" } } );
    input.id = "c_" + Math.random().toString( 36 ).slice( 2 , 10 );
    input.checked = Figures.sessionKey();
    input.addEventListener( "change" , () => {
      Figures.setSessionKey( input.checked );
      draw();
    } );
    const toggle = Dom.el( "div" , { class: "form-check mb-2 small" , children: [ input , Dom.el( "label" , { class: "form-check-label" , text: Ui.t( "figures.show_key" ) , attrs: { for: input.id } } ) ] } );
    draw();
    return Dom.el( "div" , { children: [ toggle , holder ] } );
  },

  editor( session ) {
    const doc = Doc.doc;
    const info = Timing.session( doc , session );
    const box = Dom.el( "div" );
    const about = [ Ui.row( [
      Ui.field( "sessions.name" , Ui.text( session.name , ( v ) => this.edit( Ui.t( "undo.session_renamed" ) , ( s ) => { s.name = v.trim(); } ) , { key: "ses.name" } ) , { col: "col-md-4" } ),
      // While the Order screen has visits, the count is how often this
      // session appears there, so it is shown but not typed.
      Ui.field( "sessions.count" , Ui.number( session.count , ( v ) => this.edit( Ui.t( "undo.session_changed" ) , ( s ) => { s.count = Math.max( 0 , Math.round( v ) ); } ) , { key: "ses.count" , min: 0 , step: 1 , disabled: Doc.doc.order.length > 0 } ) , { col: "col-md-2" , help: Ui.t( Doc.doc.order.length ? "sessions.count_from_order" : "sessions.count_help" ) } ),
      Ui.field( "sessions.notes" , Ui.text( session.notes , ( v ) => this.edit( Ui.t( "undo.session_changed" ) , ( s ) => { s.notes = v; } ) , { key: "ses.notes" } ) , { col: "col-md" } ),
    ] ) ];
    about.push( Ui.row( [
      Ui.field( "sessions.auto_break" , Dom.el( "div" , { class: "input-group" , children: [
        Ui.number( session.auto_break_minutes , ( v ) => this.edit( Ui.t( "undo.session_changed" ) , ( s ) => { s.auto_break_minutes = Math.max( 0 , v ); } ) , { key: "ses.autobreak" , min: 0 , step: 0.5 } ),
        Dom.el( "span" , { class: "input-group-text" , text: Ui.t( "sessions.minutes" ) } ),
      ] } ) , { col: "col-md-5" , help: Ui.t( "sessions.auto_break_help" ) } ),
      Ui.field( "sessions.run_order" , Ui.select( session.run_order , Schema.ARRANGE.map( ( v ) => [ v , Ui.t( "sessions.run_order_" + v ) ] ) , ( v ) => this.edit( Ui.t( "undo.session_changed" ) , ( s ) => { s.run_order = v; } ) , { key: "ses.runorder" } ) , { col: "col-md-5" , help: Ui.t( "sessions.run_order_help" ) } ),
    ] , "mt-1" ) );
    box.appendChild( Ui.section( Ui.t( "sessions.section_session" ) , about , { fold: "sessions.about" } ) );

    const stats = Dom.el( "div" , { class: "stat-row" } );
    const stat = ( label , value , sub ) => stats.appendChild( Dom.el( "div" , { class: "stat" , children: [
      Dom.el( "div" , { class: "stat-label" , text: label } ), Dom.el( "div" , { class: "stat-value" , text: value } ), Dom.el( "div" , { class: "stat-sub" , text: sub || "" } ),
    ] } ) );
    stat( Ui.t( "sessions.stat_length" ) , Timing.clock( info.seconds.mean ) , info.seconds.max > info.seconds.min ? Timing.clock( info.seconds.min ) + "–" + Timing.clock( info.seconds.max ) : "" );
    stat( Ui.t( "sessions.stat_runs" ) , String( info.runs ) , "" );
    const data = Timing.sessionData( doc , session );
    stat( Ui.t( "sessions.stat_data" ) , data.bytes ? Timing.size( data.bytes ) : "–" , data.unsized ? Ui.t( "sessions.stat_data_unsized" ).replace( "{n}" , data.unsized ) : Ui.t( "sessions.stat_data_sub" ) );
    stat( Ui.t( "sessions.stat_trials" ) , String( info.trials ) , Object.keys( info.counts ).map( ( id ) => ( Timing.trialTypeById( doc , id ) || {} ).name + " " + info.counts[ id ] ).join( " · " ) );
    const play = Ui.button( Ui.t( "run.play_session" ) , "play-fill" , () => RunDialog.open( {
      title: session.name || Ui.t( "sessions.unnamed" ) , kind: "session",
      build: ( options ) => Compile.sessionPlans( Doc.doc , { id: Doc.id } , session.id , options ),
    } ) , { variant: "btn-primary" , small: true , disabled: info.runs === 0 } );
    box.appendChild( Ui.section( Ui.t( "sessions.section_length" ) , stats , { actions: [ play ] , fold: "sessions.length" } ) );

    // One grid row per step: grip | start | kind | what | minutes | times |
    // length + actions.
    // In a narrow editor the minutes and actions drop to a second line
    // instead of squeezing the name to nothing (see .step-row).
    const list = Dom.el( "div" , { class: "step-list" } );
    list.appendChild( Dom.el( "div" , { class: "step-row step-head small text-body-secondary" , children: [
      Dom.el( "span" , { class: "step-start" , text: Ui.t( "sessions.col_start" ) } ),
      Dom.el( "span" , { class: "step-kind" , text: Ui.t( "sessions.col_kind" ) } ),
      Dom.el( "span" , { class: "step-what" , text: Ui.t( "sessions.col_what" ) } ),
      Dom.el( "span" , { class: "step-min" , text: Ui.t( "sessions.col_minutes" ) } ),
      Dom.el( "span" , { class: "step-rep" , text: Ui.t( "sessions.col_repeat" ) } ),
      Dom.el( "span" , { class: "step-tail" , text: Ui.t( "sessions.col_length" ) } ),
    ] } ) );
    let clock = 0;
    const autoBreak = session.auto_break_minutes * 60;
    let previous = null;
    session.steps.forEach( ( step , index ) => {
      const key = "st." + step.id;
      const on = step.enabled !== false;
      if ( on && autoBreak > 0 && step.kind === "run" && previous && previous.kind === "run" ) {
        list.appendChild( Dom.el( "div" , { class: "step-row step-auto small text-body-secondary" , children: [
          Dom.el( "span" , { class: "step-start" , text: Timing.clock( clock ) } ),
          Dom.el( "span" , { class: "step-kind" , text: Ui.t( "sessions.kind_break" ) } ),
          Dom.el( "span" , { class: "step-what fst-italic" , text: Ui.t( "sessions.auto_break_row" ) } ),
          Dom.el( "span" , { class: "step-min" } ),
          Dom.el( "span" , { class: "step-rep" } ),
          Dom.el( "div" , { class: "step-tail" , children: [ Dom.el( "span" , { class: "step-length small" , text: Timing.clock( autoBreak ) } ) ] } ),
        ] } ) );
        clock += autoBreak;
      }
      const editStep = ( label , fn ) => this.edit( label , ( s ) => {
        const target = s.steps.find( ( x ) => x.id === step.id );
        if ( target ) fn( target , s );
      } );
      let seconds = step.minutes * 60;
      const kind = Ui.select( step.kind , Schema.STEP_KINDS.map( ( k ) => [ k , Ui.t( "sessions.kind_" + k ) ] ) , ( v ) => editStep( Ui.t( "undo.step_changed" ) , ( st ) => {
        st.kind = v;
        if ( v === "run" && !st.run && Doc.doc.runs.length ) st.run = Doc.doc.runs[ 0 ].id;
      } ) , { key: key + ".kind" } );
      kind.setAttribute( "aria-label" , Ui.t( "sessions.col_kind" ) );
      let what;
      let minutes = Dom.el( "span" );
      if ( step.kind === "run" ) {
        const options = doc.runs.map( ( r ) => [ r.id , r.name || Ui.t( "runs.unnamed" ) ] );
        if ( !doc.runs.some( ( r ) => r.id === step.run ) ) options.unshift( [ step.run , Ui.t( "sessions.missing_run" ) ] );
        what = Ui.select( step.run , options , ( v ) => editStep( Ui.t( "undo.step_changed" ) , ( st ) => { st.run = v; } ) , { key: key + ".run" } );
        const run = doc.runs.find( ( r ) => r.id === step.run );
        seconds = run ? Timing.run( doc , run ).total.mean : 0;
      } else {
        what = this.stepWhat( step , key , editStep );
        // A scan whose card gives its length: the card decides, so there is
        // nothing to type (pick "None" as the card to set minutes by hand).
        minutes = step.card && step.card.seconds > 0
          ? Dom.el( "span" , { class: "small text-body-secondary" , text: Ui.t( "sessions.from_card" ) } )
          : Dom.el( "div" , { class: "input-group" , children: [
            Ui.number( step.minutes , ( v ) => editStep( Ui.t( "undo.step_changed" ) , ( st ) => { st.minutes = Math.max( 0 , v ); } ) , { key: key + ".min" , min: 0 , step: 0.5 } ),
            Dom.el( "span" , { class: "input-group-text" , text: Ui.t( "sessions.minutes" ) } ),
          ] } );
      }
      what.setAttribute( "aria-label" , Ui.t( "sessions.col_what" ) );
      // A run repeated has an automatic break between its repeats too.
      const gaps = step.kind === "run" ? ( step.repeat - 1 ) * autoBreak : 0;
      const length = seconds * step.repeat + gaps;
      const repeat = Ui.number( step.repeat , ( v ) => editStep( Ui.t( "undo.step_changed" ) , ( st ) => { st.repeat = Math.max( 1 , Math.round( v ) ); } ) , { key: key + ".rep" , min: 1 , max: 100 , step: 1 } );
      repeat.setAttribute( "aria-label" , Ui.t( "sessions.repeat_label" ) );
      const times = Dom.el( "div" , { class: "input-group" , children: [ Dom.el( "span" , { class: "input-group-text px-1" , text: "×" } ) , repeat ] } );
      const tail = Dom.el( "div" , { class: "step-tail" , children: [ Dom.el( "span" , { class: "step-length small" , text: on ? Timing.clock( length ) : Ui.t( "sessions.step_is_off" ) } ) ] } );
      if ( !Doc.readOnly ) {
        tail.appendChild( Dom.el( "div" , { class: "row-actions flex-nowrap" , children: [
          step.kind === "run" && session.run_order !== "listed"
            ? Ui.icon( step.pinned ? "pin-angle-fill" : "pin-angle" , Ui.t( step.pinned ? "sessions.step_unpin" : "sessions.step_pinned" ) , () => editStep( Ui.t( "undo.step_changed" ) , ( st ) => { st.pinned = !step.pinned; } ) )
            : Dom.el( "span" ),
          Ui.icon( on ? "toggle-on" : "toggle-off" , Ui.t( on ? "sessions.switch_off" : "sessions.switch_on" ) , () => editStep( Ui.t( "undo.step_changed" ) , ( st ) => { st.enabled = !on; } ) ),
          Ui.icon( "arrow-up" , Ui.t( "ui.move_up" ) , () => editStep( Ui.t( "undo.step_moved" ) , ( st , s ) => Ui.move( s.steps , s.steps.indexOf( st ) , -1 ) ) , { disabled: index === 0 } ),
          Ui.icon( "arrow-down" , Ui.t( "ui.move_down" ) , () => editStep( Ui.t( "undo.step_moved" ) , ( st , s ) => Ui.move( s.steps , s.steps.indexOf( st ) , 1 ) ) , { disabled: index === session.steps.length - 1 } ),
          Ui.icon( "files" , Ui.t( "ui.duplicate" ) , () => editStep( Ui.t( "undo.step_added" ) , ( st , s ) => {
            s.steps.splice( s.steps.indexOf( st ) + 1 , 0 , Object.assign( JSON.parse( JSON.stringify( st ) ) , { id: Schema.uid( "st" ) } ) );
          } ) ),
          Ui.icon( "trash" , Ui.t( "ui.delete" ) , () => editStep( Ui.t( "undo.step_deleted" ) , ( st , s ) => s.steps.splice( s.steps.indexOf( st ) , 1 ) ) , { variant: "btn-outline-danger" } ),
        ] } ) );
      }
      const row = Dom.el( "div" , { class: "step-row step-real" + ( on ? "" : " step-off" ) , children: [
        Dom.el( "span" , { class: "step-start small text-body-secondary" , text: on ? Timing.clock( clock ) : "" } ),
        Dom.el( "div" , { class: "step-kind" , children: [ kind ] } ),
        Dom.el( "div" , { class: "step-what" , children: [ what ] } ),
        Dom.el( "div" , { class: "step-min" , children: [ minutes ] } ),
        Dom.el( "div" , { class: "step-rep" , children: [ times ] } ),
        tail,
      ] } );
      if ( !Doc.readOnly ) row.prepend( this.grip( row , list , session , step ) );
      list.appendChild( row );
      if ( on ) {
        clock += length;
        previous = step;
      }
    } );
    list.appendChild( Dom.el( "div" , { class: "step-row step-end small" , children: [
      Dom.el( "span" , { class: "step-start fw-semibold" , text: Timing.clock( clock ) } ),
      Dom.el( "span" , { class: "step-kind text-body-secondary" , text: Ui.t( "sessions.end" ) } ),
    ] } ) );
    const steps = [ list ];
    if ( !Doc.readOnly ) {
      const add = Dom.el( "div" , { class: "row-actions mt-2" } );
      Schema.STEP_KINDS.forEach( ( kind ) => add.appendChild( Ui.button( Ui.t( "sessions.add_" + kind ) , "plus" , () => this.edit( Ui.t( "undo.step_added" ) , ( s , d ) => {
        s.steps.push( Schema.step( kind , kind === "run" && d.runs.length ? d.runs[ 0 ].id : "" ) );
      } ) , { small: true } ) ) );
      steps.push( add );
    }
    steps.push( Dom.el( "div" , { class: "mt-2" , children: [ Tables.actions( () => Tables.session( Doc.doc , session ) ) ] } ) );
    box.appendChild( Ui.section( Ui.t( "sessions.steps" ) , steps , { fold: "sessions.steps" } ) );
    box.appendChild( Draw.section( "session" , session , () => Designer.repaint( this.name ) ) );
    box.appendChild( Ui.section( Ui.t( "figures.heading" ) , this.figure( session ) , { fold: "sessions.figure" } ) );

    const footer = Dom.el( "div" , { class: "row-actions mt-3" } );
    footer.appendChild( Ui.button( Ui.t( "ui.duplicate" ) , "files" , () => {
      const copy = this.copySession( session );
      Doc.change( Ui.t( "undo.session_added" ) , ( d ) => d.sessions.push( copy ) );
      this.selected = copy.id;
      Designer.refresh();
    } , { editOnly: true } ) );
    footer.appendChild( Ui.button( Ui.t( "ui.delete" ) , "trash" , () => {
      Doc.change( Ui.t( "undo.session_deleted" ) , ( d ) => { d.sessions = d.sessions.filter( ( s ) => s.id !== session.id ); } , { toast: true } );
    } , { variant: "btn-outline-danger" , editOnly: true } ) );
    box.appendChild( footer );
    return box;
  },
};
