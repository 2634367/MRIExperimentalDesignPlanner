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
  // The step group being edited instead of a session, if any.
  group: null,

  current() {
    const all = Doc.doc.sessions;
    if ( !all.some( ( s ) => s.id === this.selected ) ) this.selected = all.length ? all[ 0 ].id : null;
    return all.find( ( s ) => s.id === this.selected ) || null;
  },

  focus( id ) {
    this.selected = id;
    this.group = null;
  },

  currentGroup() {
    return this.group ? Doc.doc.step_groups.find( ( g ) => g.id === this.group ) || null : null;
  },

  editGroup( label , fn , options ) {
    const id = this.group;
    Doc.change( label , ( d ) => {
      const group = d.step_groups.find( ( g ) => g.id === id );
      if ( group ) fn( group , d );
    } , options );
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

  // The sessions' folder tree (static/js/foldertree.js).
  folders() {
    if ( !this.tree ) {
      this.tree = FolderTree.make( {
        library: "sessions",
        selected: () => this.selected,
        pick: ( id ) => {
          this.selected = id;
          this.group = null;
          Designer.refresh();
        },
        chip: ( s ) => ( { id: s.id , name: s.name , meta: Timing.clock( Timing.session( Doc.doc , s ).seconds.mean ) } ),
        add: ( folder ) => this.addSession( folder ),
        copy: ( s , folder ) => this.copySession( s , folder ),
      } );
    }
    return this.tree;
  },

  render( root ) {
    root.replaceChildren();
    root.appendChild( Ui.muted( Ui.t( "sessions.description" ) ) );
    const session = this.current();
    const tree = this.folders();
    // While a step group is open, no session chip is picked.
    const group = this.currentGroup();
    if ( !group ) this.group = null;
    root.appendChild( tree.render( ( add ) => tree.chips( Doc.doc.sessions , add ) , Ui.t( "sessions.new" ) ) );
    root.appendChild( this.groupsBar( group ) );
    if ( group ) root.appendChild( this.groupEditor( group ) );
    else root.appendChild( session ? this.editor( session ) : Ui.empty( Ui.t( "sessions.none" ) ) );
  },

  // Step groups: steps several sessions share, kept once. A row of chips
  // under the sessions; picking one edits it in place of a session.
  groupsBar( group ) {
    const doc = Doc.doc;
    const bar = Dom.el( "div" , { class: "step-groups-bar" } );
    bar.appendChild( Dom.el( "span" , { class: "small text-body-secondary fw-semibold" , text: Ui.t( "sessions.groups" ) , attrs: { title: Ui.t( "sessions.groups_help" ) } } ) );
    const add = Ui.button( Ui.t( "sessions.new_group" ) , "plus-lg" , () => this.addGroup() , { small: true , editOnly: true } );
    const chips = Ui.picker( doc.step_groups.map( ( g ) => ( { id: g.id , name: g.name , meta: Timing.clock( Timing.groupSeconds( doc , g.id ) ) } ) ) , group ? group.id : null , ( id ) => {
      this.group = id;
      Designer.refresh();
    } , { unnamed: Ui.t( "sessions.unnamed_group" ) , chips: true , add: add } );
    bar.appendChild( chips );
    return bar;
  },

  addGroup( steps ) {
    const fresh = Schema.stepGroup( Doc.nextName( "step_groups" , "sessions.group_default_name" ) );
    if ( steps ) fresh.steps = steps;
    Doc.change( Ui.t( "undo.group_added" ) , ( d ) => d.step_groups.push( fresh ) );
    this.group = fresh.id;
    Designer.refresh();
  },

  // A step group's own editor: its name, where it is used, and its steps,
  // in the same table a session's steps use.
  groupEditor( group ) {
    const doc = Doc.doc;
    const usedBy = Validate.usages( doc , "step_group" , group.id );
    const box = Dom.el( "div" );
    const about = [ Ui.row( [
      Ui.field( "sessions.group_name" , Ui.text( group.name , ( v ) => this.editGroup( Ui.t( "undo.group_changed" ) , ( g ) => { g.name = v.trim(); } ) , { key: "sg.name" } ) , { col: "col-md-4" } ),
      Ui.field( "sessions.notes" , Ui.text( group.notes , ( v ) => this.editGroup( Ui.t( "undo.group_changed" ) , ( g ) => { g.notes = v; } ) , { key: "sg.notes" } ) , { col: "col-md" } ),
    ] ) ];
    about.push( Ui.muted( usedBy.length ? Ui.t( "sessions.group_used_by" ) + " " + usedBy.join( ", " ) : Ui.t( "sessions.group_unused" ) , "mt-2" ) );
    box.appendChild( Ui.section( Ui.t( "sessions.section_group" ) , about , { fold: "sessions.group" } ) );
    box.appendChild( Ui.section( Ui.t( "sessions.steps" ) , this.stepsList( group , ( label , fn ) => this.editGroup( label , fn ) , true ) , { fold: "sessions.groupsteps" } ) );
    const footer = Dom.el( "div" , { class: "row-actions mt-3" } );
    footer.appendChild( Ui.button( Ui.t( "ui.duplicate" ) , "files" , () => {
      const copy = JSON.parse( JSON.stringify( group ) );
      copy.id = Schema.uid( "sg" );
      copy.name = ( group.name || Ui.t( "sessions.unnamed_group" ) ) + " " + Ui.t( "ui.copy_suffix" );
      copy.steps.forEach( ( st ) => { st.id = Schema.uid( "st" ); } );
      Doc.change( Ui.t( "undo.group_added" ) , ( d ) => d.step_groups.push( copy ) );
      this.group = copy.id;
      Designer.refresh();
    } , { editOnly: true } ) );
    footer.appendChild( Ui.button( Ui.t( "sessions.group_unpack" ) , "box-arrow-up" , () => this.unpackGroup( group ) , { editOnly: true , disabled: !usedBy.length , title: Ui.t( "sessions.group_unpack_title" ) } ) );
    footer.appendChild( Ui.button( Ui.t( "ui.delete" ) , "trash" , () => {
      if ( usedBy.length ) {
        Dom.toast( Ui.t( "sessions.group_still_used" ) + " " + usedBy.join( ", " ) , "error" );
        return;
      }
      Doc.change( Ui.t( "undo.group_deleted" ) , ( d ) => { d.step_groups = d.step_groups.filter( ( g ) => g.id !== group.id ); } , { toast: true } );
      this.group = null;
    } , { variant: "btn-outline-danger" , editOnly: true } ) );
    box.appendChild( footer );
    return box;
  },

  // Writes the group's steps back into every session that uses it (new
  // ids), so the group can go; each session plays just as it did.
  unpackGroup( group ) {
    Doc.change( Ui.t( "undo.group_unpacked" ) , ( d ) => {
      const g = d.step_groups.find( ( x ) => x.id === group.id );
      if ( !g ) return;
      d.sessions.forEach( ( s ) => {
        for ( let i = s.steps.length - 1; i >= 0; i -= 1 ) {
          const step = s.steps[ i ];
          if ( step.kind !== "group" || step.group !== g.id ) continue;
          const copies = [];
          for ( let r = 0; r < ( step.repeat || 1 ); r += 1 ) {
            g.steps.forEach( ( inner ) => copies.push( Object.assign( JSON.parse( JSON.stringify( inner ) ) , { id: Schema.uid( "st" ) , enabled: inner.enabled !== false && step.enabled !== false } ) ) );
          }
          s.steps.splice( i , 1 , ...copies );
        }
      } );
    } , { toast: true } );
  },

  // What makes two steps the same, for finding a group's steps in other
  // sessions.
  stepKey( step ) {
    return JSON.stringify( [ step.kind , step.run , step.group , step.name , step.minutes , step.card ? step.card.id : "" , step.enabled !== false , step.repeat , Boolean( step.pinned ) ] );
  },

  // Where the same steps stand, one after another, in a list of steps: the
  // index of the first, or -1.
  findRun( steps , wanted ) {
    const keys = steps.map( ( st ) => this.stepKey( st ) );
    const want = wanted.map( ( st ) => this.stepKey( st ) );
    for ( let i = 0; i + want.length <= keys.length; i += 1 ) {
      if ( want.every( ( k , j ) => keys[ i + j ] === k ) ) return i;
    }
    return -1;
  },

  // Steps from..to of this session become a new step group, and the session
  // uses the group in their place; so can every other session that has the
  // same steps one after another. Plays exactly as before, one undo step.
  async groupFromSteps( session ) {
    const plain = session.steps.filter( ( st ) => st.kind !== "group" );
    if ( !plain.length ) return;
    const label = ( st , i ) => ( i + 1 ) + ". " + Ui.t( "sessions.kind_" + st.kind ) + ( st.kind === "run" ? " " + ( ( Doc.doc.runs.find( ( r ) => r.id === st.run ) || {} ).name || "" ) : st.name ? " " + st.name : "" );
    const options = session.steps.map( ( st , i ) => [ String( i ) , label( st , i ) ] );
    let from = String( session.steps.findIndex( ( st ) => st.kind !== "group" ) );
    let to = from;
    for ( let i = Number( from ); i < session.steps.length && session.steps[ i ].kind !== "run" && session.steps[ i ].kind !== "group"; i += 1 ) to = String( i );
    const name = Dom.el( "input" , { class: "form-control" , attrs: { type: "text" , value: Ui.t( "sessions.group_default_setup" ) } } );
    const selectFrom = Dom.el( "select" , { class: "form-select" } );
    const selectTo = Dom.el( "select" , { class: "form-select" } );
    options.forEach( ( [ v , text ] ) => {
      selectFrom.appendChild( Dom.el( "option" , { text: text , attrs: { value: v } } ) );
      selectTo.appendChild( Dom.el( "option" , { text: text , attrs: { value: v } } ) );
    } );
    selectFrom.value = from;
    selectTo.value = to;
    const others = Dom.el( "input" , { class: "form-check-input" , attrs: { type: "checkbox" , id: "sg-others" } } );
    others.checked = true;
    const othersLabel = Dom.el( "label" , { class: "form-check-label" , attrs: { for: "sg-others" } } );
    const note = Dom.el( "div" , { class: "small text-body-secondary mt-2" } );
    const picked = () => {
      const a = Math.min( Number( selectFrom.value ) , Number( selectTo.value ) );
      const b = Math.max( Number( selectFrom.value ) , Number( selectTo.value ) );
      return session.steps.slice( a , b + 1 );
    };
    const matches = () => {
      const steps = picked();
      return Doc.doc.sessions.filter( ( s ) => s.id !== session.id && this.findRun( s.steps , steps ) >= 0 );
    };
    const update = () => {
      const steps = picked();
      const found = matches();
      othersLabel.textContent = Ui.t( "sessions.group_also" ).replace( "{n}" , found.length );
      others.disabled = !found.length;
      note.textContent = steps.some( ( st ) => st.kind === "group" ) ? Ui.t( "sessions.group_no_groups" ) : ( found.length ? found.map( ( s ) => s.name || Ui.t( "sessions.unnamed" ) ).join( ", " ) : "" );
    };
    selectFrom.addEventListener( "change" , update );
    selectTo.addEventListener( "change" , update );
    update();
    const body = Dom.el( "div" , { children: [
      Ui.muted( Ui.t( "sessions.group_from_intro" ) , "mb-3" ),
      Dom.el( "label" , { class: "form-label" , text: Ui.t( "sessions.group_name" ) } ), name,
      Dom.el( "div" , { class: "row g-2 mt-1" , children: [
        Dom.el( "div" , { class: "col-sm-6" , children: [ Dom.el( "label" , { class: "form-label" , text: Ui.t( "sessions.group_first" ) } ) , selectFrom ] } ),
        Dom.el( "div" , { class: "col-sm-6" , children: [ Dom.el( "label" , { class: "form-label" , text: Ui.t( "sessions.group_last" ) } ) , selectTo ] } ),
      ] } ),
      Dom.el( "div" , { class: "form-check mt-3" , children: [ others , othersLabel ] } ),
      note,
    ] } );
    const ok = await Ui.dialog( {
      title: Ui.t( "sessions.group_from_title" ),
      body: body,
      buttons: [
        { text: Ui.t( "ui.cancel" ) , value: false },
        { text: Ui.t( "sessions.group_from_ok" ) , icon: "collection" , variant: "btn-primary" , value: true },
      ],
    } );
    const steps = picked();
    if ( !ok || !steps.length || steps.some( ( st ) => st.kind === "group" ) ) return;
    const targets = new Set( [ session.id ].concat( others.checked ? matches().map( ( s ) => s.id ) : [] ) );
    const group = Schema.stepGroup( name.value.trim() || Ui.t( "sessions.group_default_setup" ) );
    group.steps = steps.map( ( st ) => Object.assign( JSON.parse( JSON.stringify( st ) ) , { id: Schema.uid( "st" ) } ) );
    Doc.change( Ui.t( "undo.group_added" ) , ( d ) => {
      d.step_groups.push( group );
      d.sessions.forEach( ( s ) => {
        if ( !targets.has( s.id ) ) return;
        const at = this.findRun( s.steps , steps );
        if ( at < 0 ) return;
        s.steps.splice( at , steps.length , Object.assign( Schema.step( "group" ) , { group: group.id } ) );
      } );
    } );
    Designer.refresh();
  },

  addSession( folder ) {
    const doc = Doc.doc;
    const fresh = Schema.session( Doc.nextName( "sessions" , "sessions.default_name" ) , doc.runs.length ? doc.runs[ 0 ].id : "" );
    fresh.folder = folder || "";
    Doc.change( Ui.t( "undo.session_added" ) , ( d ) => d.sessions.push( fresh ) );
    this.folders().openPath( fresh.folder );
    this.selected = fresh.id;
    Designer.refresh();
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
  grip( row , list , edit , step ) {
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
          edit( Ui.t( "undo.step_moved" ) , ( s ) => {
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

  // The steps of a session or (inGroup) a step group as a table: one row
  // per step with its start time, kind, what it is, minutes, repeats and
  // length, then buttons to add steps. edit( label , fn( holder , doc ) )
  // changes the holder.
  stepsList( holder , edit , inGroup ) {
    const doc = Doc.doc;
    const kinds = Schema.STEP_KINDS.filter( ( k ) => !inGroup || k !== "group" );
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
    const autoBreak = ( inGroup ? 0 : holder.auto_break_minutes ) * 60;
    let previous = null;
    holder.steps.forEach( ( step , index ) => {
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
      const editStep = ( label , fn ) => edit( label , ( s ) => {
        const target = s.steps.find( ( x ) => x.id === step.id );
        if ( target ) fn( target , s );
      } );
      let seconds = step.minutes * 60;
      const kind = Ui.select( step.kind , kinds.map( ( k ) => [ k , Ui.t( "sessions.kind_" + k ) ] ) , ( v ) => editStep( Ui.t( "undo.step_changed" ) , ( st ) => {
        st.kind = v;
        if ( v === "run" && !st.run && Doc.doc.runs.length ) st.run = Doc.doc.runs[ 0 ].id;
        if ( v === "group" && !st.group && Doc.doc.step_groups.length ) st.group = Doc.doc.step_groups[ 0 ].id;
      } ) , { key: key + ".kind" } );
      kind.setAttribute( "aria-label" , Ui.t( "sessions.col_kind" ) );
      let what;
      let minutes = Dom.el( "span" );
      if ( step.kind === "group" ) {
        const options = doc.step_groups.map( ( g ) => [ g.id , g.name || Ui.t( "sessions.unnamed_group" ) ] );
        if ( !doc.step_groups.some( ( g ) => g.id === step.group ) ) options.unshift( [ step.group , Ui.t( "sessions.missing_group" ) ] );
        const pick = Ui.select( step.group , options , ( v ) => editStep( Ui.t( "undo.step_changed" ) , ( st ) => { st.group = v; } ) , { key: key + ".group" } );
        const open = Ui.icon( "box-arrow-up-right" , Ui.t( "sessions.group_open" ) , () => {
          this.group = step.group;
          Designer.refresh();
        } );
        const inner = Timing.groupSteps( doc , step.group ).map( ( st ) => st.kind === "run" ? ( ( doc.runs.find( ( r ) => r.id === st.run ) || {} ).name || Ui.t( "runs.unnamed" ) ) : st.name || Ui.t( "sessions.kind_" + st.kind ) );
        what = Dom.el( "div" , { children: [
          Dom.el( "div" , { class: "input-group" , children: [ pick , open ] } ),
          Dom.el( "div" , { class: "small text-body-secondary step-group-list" , text: inner.join( " · " ) } ),
        ] } );
        pick.setAttribute( "aria-label" , Ui.t( "sessions.col_what" ) );
        minutes = Dom.el( "span" , { class: "small text-body-secondary" , text: Ui.t( "sessions.from_group" ) } );
        seconds = Timing.groupSeconds( doc , step.group , autoBreak / 60 );
      } else if ( step.kind === "run" ) {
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
      if ( step.kind !== "group" ) what.setAttribute( "aria-label" , Ui.t( "sessions.col_what" ) );
      // A run repeated has an automatic break between its repeats too.
      const gaps = step.kind === "run" ? ( step.repeat - 1 ) * autoBreak : 0;
      const length = seconds * step.repeat + gaps;
      const repeat = Ui.number( step.repeat , ( v ) => editStep( Ui.t( "undo.step_changed" ) , ( st ) => { st.repeat = Math.max( 1 , Math.round( v ) ); } ) , { key: key + ".rep" , min: 1 , max: 100 , step: 1 } );
      repeat.setAttribute( "aria-label" , Ui.t( "sessions.repeat_label" ) );
      const times = Dom.el( "div" , { class: "input-group" , children: [ Dom.el( "span" , { class: "input-group-text px-1" , text: "×" } ) , repeat ] } );
      const tail = Dom.el( "div" , { class: "step-tail" , children: [ Dom.el( "span" , { class: "step-length small" , text: on ? Timing.clock( length ) : Ui.t( "sessions.step_is_off" ) } ) ] } );
      if ( !Doc.readOnly ) {
        tail.appendChild( Dom.el( "div" , { class: "row-actions flex-nowrap" , children: [
          step.kind === "run" && ( inGroup ? "listed" : holder.run_order ) !== "listed"
            ? Ui.icon( step.pinned ? "pin-angle-fill" : "pin-angle" , Ui.t( step.pinned ? "sessions.step_unpin" : "sessions.step_pinned" ) , () => editStep( Ui.t( "undo.step_changed" ) , ( st ) => { st.pinned = !step.pinned; } ) )
            : Dom.el( "span" ),
          Ui.icon( on ? "toggle-on" : "toggle-off" , Ui.t( on ? "sessions.switch_off" : "sessions.switch_on" ) , () => editStep( Ui.t( "undo.step_changed" ) , ( st ) => { st.enabled = !on; } ) ),
          Ui.icon( "arrow-up" , Ui.t( "ui.move_up" ) , () => editStep( Ui.t( "undo.step_moved" ) , ( st , s ) => Ui.move( s.steps , s.steps.indexOf( st ) , -1 ) ) , { disabled: index === 0 } ),
          Ui.icon( "arrow-down" , Ui.t( "ui.move_down" ) , () => editStep( Ui.t( "undo.step_moved" ) , ( st , s ) => Ui.move( s.steps , s.steps.indexOf( st ) , 1 ) ) , { disabled: index === holder.steps.length - 1 } ),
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
      if ( !Doc.readOnly ) row.prepend( this.grip( row , list , edit , step ) );
      list.appendChild( row );
      if ( on ) {
        clock += length;
        previous = step.kind === "group" ? Timing.groupSteps( doc , step.group ).slice( -1 )[ 0 ] || previous : step;
      }
    } );
    list.appendChild( Dom.el( "div" , { class: "step-row step-end small" , children: [
      Dom.el( "span" , { class: "step-start fw-semibold" , text: Timing.clock( clock ) } ),
      Dom.el( "span" , { class: "step-kind text-body-secondary" , text: Ui.t( "sessions.end" ) } ),
    ] } ) );
    const steps = [ list ];
    if ( !Doc.readOnly ) {
      const add = Dom.el( "div" , { class: "row-actions mt-2" } );
      kinds.forEach( ( kind ) => add.appendChild( Ui.button( Ui.t( "sessions.add_" + kind ) , "plus" , () => edit( Ui.t( "undo.step_added" ) , ( s , d ) => {
        const fresh = Schema.step( kind , kind === "run" && d.runs.length ? d.runs[ 0 ].id : "" );
        if ( kind === "group" && d.step_groups.length ) fresh.group = d.step_groups[ 0 ].id;
        s.steps.push( fresh );
      } ) , { small: true } ) ) );
      if ( !inGroup ) add.appendChild( Ui.button( Ui.t( "sessions.group_from" ) , "collection" , () => this.groupFromSteps( holder ) , { small: true , title: Ui.t( "sessions.group_from_help" ) } ) );
      steps.push( add );
    }
    return steps;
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

    const steps = this.stepsList( session , ( label , fn ) => this.edit( label , fn ) , false );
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
