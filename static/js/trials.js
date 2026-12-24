// The Trial types screen. A trial type is an ordered list of phases; each
// phase lasts a fixed or jittered time and shows a stack of layers. If the
// trial type draws from a prompt list, each trial gets one item and the
// layers' {column} values come from it.
//
// What used to be "conditions" is just this: two trial types that differ in
// their cue are two trial types. (Or one trial type, with the cue as a
// column of the prompt list.)
const Trials = {
  name: "trials",
  selected: null,
  previewItems: {},

  current() {
    const all = Doc.doc.trial_types;
    if ( !all.some( ( t ) => t.id === this.selected ) ) this.selected = all.length ? all[ 0 ].id : null;
    return all.find( ( t ) => t.id === this.selected ) || null;
  },

  focus( id ) {
    this.selected = id;
  },

  // What the address names an item by (Nav.url): its name.
  items() {
    return Doc.doc.trial_types;
  },

  edit( label , fn , options ) {
    const id = this.selected;
    Doc.change( label , ( d ) => {
      const tt = d.trial_types.find( ( t ) => t.id === id );
      if ( tt ) fn( tt , d );
    } , options );
  },

  // The trial types' folder tree (static/js/foldertree.js).
  folders() {
    if ( !this.tree ) {
      this.tree = FolderTree.make( {
        library: "trial_types",
        selected: () => this.selected,
        pick: ( id ) => {
          this.selected = id;
          Designer.refresh();
        },
        chip: ( t ) => ( { id: t.id , name: t.name , color: t.color , meta: Timing.clock( Timing.trial( Doc.doc , t ).mean ) } ),
        add: ( folder ) => this.addType( folder ),
        copy: ( t , folder ) => this.copyType( t , folder ),
      } );
    }
    return this.tree;
  },

  addType( folder ) {
    const doc = Doc.doc;
    const fresh = Schema.trialType( Doc.nextName( "trial_types" , "trials.default_name" ) );
    if ( doc.lists.length ) fresh.list = doc.lists[ 0 ].id;
    fresh.folder = folder || "";
    Doc.change( Ui.t( "undo.trial_added" ) , ( d ) => d.trial_types.push( fresh ) );
    this.folders().openPath( fresh.folder );
    this.selected = fresh.id;
    Designer.refresh();
  },

  // A copy with new ids, in the same folder unless one is given.
  copyType( tt , folder ) {
    const copy = JSON.parse( JSON.stringify( tt ) );
    copy.id = Schema.uid( "tt" );
    copy.name = ( tt.name || Ui.t( "trials.unnamed" ) ) + " " + Ui.t( "ui.copy_suffix" );
    copy.phases.forEach( ( p ) => { p.id = Schema.uid( "ph" ); p.layers.forEach( ( l ) => { l.id = Schema.uid( "l" ); } ); } );
    if ( folder != null ) copy.folder = folder;
    return copy;
  },

  render( root ) {
    const doc = Doc.doc;
    root.replaceChildren();
    root.appendChild( Ui.muted( Ui.t( "trials.description" ) ) );
    const tt = this.current();
    const manage = tt ? this.manage( tt ) : [];
    // A dropdown (or the folder tree) above the editor, which gets the full
    // width.
    const tree = this.folders();
    root.appendChild( tree.render( ( add ) => Ui.picker( doc.trial_types.map( ( t ) => ( { id: t.id , name: t.name , color: t.color , meta: Timing.clock( Timing.trial( doc , t ).mean ) } ) ) , this.selected , ( id ) => {
      this.selected = id;
      Designer.refresh();
    } , { unnamed: Ui.t( "trials.unnamed" ) , dropdown: true , add: [ add ].concat( manage ) , label: Ui.t( "nav.trials" ) } ) , Ui.t( "trials.new" ) , manage ) );
    root.appendChild( tt ? this.editor( tt ) : Ui.empty( Ui.t( "trials.none" ) ) );
  },

  editor( tt ) {
    const doc = Doc.doc;
    const list = doc.lists.find( ( l ) => l.id === tt.list ) || null;
    const box = Dom.el( "div" );
    const usedBy = Validate.usages( doc , "trial_type" , tt.id );

    const about = [ Ui.row( [
      Ui.field( "trials.name" , Ui.text( tt.name , ( v ) => this.edit( Ui.t( "undo.trial_renamed" ) , ( t ) => { t.name = v.trim(); } ) , { key: "tt.name" } ) , { col: "col-md-5" } ),
      Ui.field( "trials.color" , Ui.color( tt.color , ( v ) => this.edit( Ui.t( "undo.trial_changed" ) , ( t ) => { t.color = v; } ) , { key: "tt.color" } ) , { col: "col-md-2" } ),
      Ui.field( "trials.notes" , Ui.text( tt.notes , ( v ) => this.edit( Ui.t( "undo.trial_changed" ) , ( t ) => { t.notes = v; } ) , { key: "tt.notes" } ) , { col: "col-md" } ),
    ] ) ];
    if ( usedBy.length ) about.push( Ui.muted( Ui.t( "trials.used_by" ) + " " + usedBy.join( ", " ) , "mt-2" ) );
    box.appendChild( Ui.section( Ui.t( "trials.section_trial" ) , about , { fold: "trials.about" } ) );

    // Where items come from.
    const listOptions = [ [ "" , Ui.t( "trials.no_list" ) ] ].concat( doc.lists.map( ( l ) => [ l.id , l.name || Ui.t( "lists.unnamed" ) ] ) );
    const fields = [ Ui.field( "trials.list" , Ui.select( tt.list , listOptions , ( v ) => this.edit( Ui.t( "undo.trial_changed" ) , ( t ) => { t.list = v; t.balance_by = ""; t.filters = []; } ) , { key: "tt.list" } ) , { col: "col-md-4" } ) ];
    if ( list ) {
      fields.push( Ui.field( "trials.order" , Ui.select( tt.order , [ [ "shuffle" , Ui.t( "trials.order_shuffle" ) ] , [ "sequential" , Ui.t( "trials.order_sequential" ) ] ] , ( v ) => this.edit( Ui.t( "undo.trial_changed" ) , ( t ) => { t.order = v; } ) , { key: "tt.order" } ) , { col: "col-md" } ) );
      // Shuffled draws offer every rule; a list in order only restarts the
      // list each visit ("session") or carries on across visits ("study").
      const repeatValues = tt.order === "shuffle" ? Schema.NO_REPEAT : [ "session" , "study" ];
      const repeatNow = repeatValues.includes( tt.no_repeat ) ? tt.no_repeat : repeatValues[ 0 ];
      const repeatHelp = Ui.t( tt.order === "shuffle" ? "trials.no_repeat_help_" + repeatNow : "trials.no_repeat_seq_help_" + repeatNow );
      fields.push( Ui.field( "trials.no_repeat" , Ui.select( repeatNow , repeatValues.map( ( v ) => [ v , Ui.t( "trials.no_repeat_" + v ) ] ) , ( v ) => this.edit( Ui.t( "undo.trial_changed" ) , ( t ) => { t.no_repeat = v; } ) , { key: "tt.norepeat" } ) , { col: "col-md" , help: repeatHelp } ) );
      if ( tt.order === "shuffle" ) {
        fields.push( Ui.field( "trials.balance_by" , Ui.select( tt.balance_by , [ [ "" , Ui.t( "trials.balance_none" ) ] ].concat( list.columns.filter( ( c ) => !Schema.isMediaColumn( c ) ).map( ( c ) => [ c.key , c.label || c.key ] ) ) , ( v ) => this.edit( Ui.t( "undo.trial_changed" ) , ( t ) => { t.balance_by = v; } ) , { key: "tt.balance" } ) , { col: "col-md" } ) );
        const pair = tt.balance_by ? Compile.balancePair( tt , Compile.itemsFor( tt , list ) ) : null;
        if ( pair ) {
          fields.push( Ui.field( "trials.balance_pct" , Ui.number( tt.balance_pct , ( v ) => this.edit( Ui.t( "undo.trial_changed" ) , ( t ) => { t.balance_pct = Math.max( 0 , Math.min( 100 , v ) ); } ) , { key: "tt.balancepct" , min: 0 , max: 100 , step: 1 } ) , { col: "col-md-2" , help: Ui.t( "trials.balance_pct_help" ).replace( "{value}" , pair[ 0 ] ) } ) );
        }
      }
    }
    box.appendChild( Ui.section( Ui.t( "trials.prompts_heading" ) , [ Ui.row( fields ) ].concat( list ? this.filterRows( tt , list ) : [] ) , { fold: "trials.items" } ) );

    // The trial at a glance, and ways to see it run.
    const span = Timing.trial( doc , tt );
    const strip = this.strip( tt );
    const actions = Dom.el( "div" , { class: "row-actions mt-2 align-items-center" } );
    let itemSelect = null;
    const drawable = Compile.itemsFor( tt , list );
    if ( drawable.length ) {
      const options = [ [ "" , Ui.t( "trials.random_item" ) ] ].concat( drawable.map( ( item ) => [ item.id , Compile.itemLabel( item , list ).slice( 0 , 60 ) ] ) );
      itemSelect = Ui.select( this.previewItems[ tt.id ] || "" , options , ( v ) => {
        this.previewItems[ tt.id ] = v;
        Designer.refresh();
      } , { small: true , key: "tt.previewitem" } );
      itemSelect.disabled = false;
      itemSelect.classList.add( "w-auto" );
      actions.appendChild( Dom.el( "span" , { class: "small text-body-secondary" , text: Ui.t( "trials.preview_item" ) } ) );
      actions.appendChild( itemSelect );
    }
    actions.appendChild( Ui.button( Ui.t( "run.play_trial" ) , "play-fill" , () => this.play( tt ) , { variant: "btn-primary" , small: true } ) );
    box.appendChild( Ui.section( Ui.t( "trials.timeline" ) + " · " + Timing.describe( span ) , [ strip , actions ] , { fold: "trials.timeline" } ) );

    // Phases.
    const item = this.previewItem( tt , list );
    const addPhase = Ui.button( Ui.t( "trials.add_phase" ) , "plus-lg" , () => this.edit( Ui.t( "undo.phase_added" ) , ( t ) => {
      t.phases.push( Schema.phase( Ui.t( "trials.new_phase" ) + " " + ( t.phases.length + 1 ) , Schema.duration( "fixed" , 1 ) , Schema.fixation() ) );
    } ) , { variant: "btn-outline-primary" , small: true , editOnly: true } );
    box.appendChild( Ui.section( Ui.t( "trials.phases" ) + " (" + tt.phases.length + ")" , tt.phases.map( ( phase , index ) => this.phaseCard( tt , phase , index , list , item ) ).concat( [
      Dom.el( "div" , { class: "mt-2" , children: [ Tables.actions( () => Tables.phases( Doc.doc , tt ) ) ] } ),
    ] ) , { actions: [ addPhase ] , fold: "trials.phases" } ) );

    box.appendChild( this.responses( tt ) );
    box.appendChild( Ui.section( Ui.t( "figures.heading" ) , Charts.figure( ( light , width ) => Figures.trial( Doc.doc , tt , light , width ) , "trial-" + ( tt.name || tt.id ) ) , { fold: "trials.figure" } ) );

    return box;
  },

  // Duplicate / delete, beside "New trial type" above the editor.
  manage( tt ) {
    const usedBy = Validate.usages( Doc.doc , "trial_type" , tt.id );
    const buttons = [];
    buttons.push( Ui.button( Ui.t( "ui.duplicate" ) , "files" , () => {
      const copy = this.copyType( tt );
      Doc.change( Ui.t( "undo.trial_added" ) , ( d ) => d.trial_types.push( copy ) );
      this.selected = copy.id;
      Designer.refresh();
    } , { editOnly: true } ) );
    buttons.push( Ui.button( Ui.t( "ui.delete" ) , "trash" , () => {
      if ( usedBy.length ) {
        Dom.toast( Ui.t( "trials.still_used" ) + " " + usedBy.join( ", " ) , "error" );
        return;
      }
      Doc.change( Ui.t( "undo.trial_deleted" ) , ( d ) => { d.trial_types = d.trial_types.filter( ( t ) => t.id !== tt.id ); } , { toast: true } );
    } , { variant: "btn-outline-danger" , editOnly: true } ) );
    return buttons;
  },

  previewItem( tt , list ) {
    const items = Compile.itemsFor( tt , list );
    if ( !items.length ) return null;
    return items.find( ( i ) => i.id === this.previewItems[ tt.id ] ) || items[ 0 ];
  },

  // "Only items where [column] is one of [values]", then any number of "and
  // where" rows, each on another column. A row's chips are the values its
  // column holds in the list, counted among the items the other rows let
  // through. Picking "no filter" / "remove" in a row's select drops it.
  filterRows( tt , list ) {
    const columns = list.columns.filter( ( c ) => !Schema.isMediaColumn( c ) );
    const rows = tt.filters.filter( ( row ) => columns.some( ( c ) => c.key === row.column ) );
    const valueOf = ( item , key ) => ( item.values[ key ] == null ? "" : String( item.values[ key ] ) );
    const out = [];
    const shown = rows.length ? rows : [ { column: "" , values: [] } ];
    shown.forEach( ( row , index ) => {
      const others = rows.filter( ( r , i ) => i !== index ).map( ( r ) => r.column );
      const free = columns.filter( ( c ) => !others.includes( c.key ) );
      const none = Ui.t( index ? "trials.filter_remove" : "trials.filter_all" );
      const options = [ [ "" , none ] ].concat( free.map( ( c ) => [ c.key , c.label || c.key ] ) );
      const fields = [ Ui.field( index ? "trials.filter_and" : "trials.filter" , Ui.select( row.column , options , ( v ) => this.edit( Ui.t( "undo.trial_changed" ) , ( t ) => {
        const kept = t.filters.filter( ( r ) => columns.some( ( c ) => c.key === r.column ) );
        if ( !v ) kept.splice( index , 1 );
        else kept[ index ] = { column: v , values: [] };
        t.filters = kept;
      } ) , { key: "tt.filter." + index } ) , { col: "col-md-3" } ) ];
      if ( row.column ) {
        const column = columns.find( ( c ) => c.key === row.column );
        const pool = Compile.itemsFor( tt , list , tt.filters.indexOf( row ) );
        const values = [];
        list.items.forEach( ( item ) => { const v = valueOf( item , row.column ); if ( !values.includes( v ) ) values.push( v ); } );
        row.values.forEach( ( v ) => { if ( !values.includes( v ) ) values.push( v ); } );
        const wrap = Dom.el( "div" , { class: "chip-row" } );
        values.forEach( ( v ) => {
          const on = row.values.includes( v );
          const count = pool.filter( ( item ) => valueOf( item , row.column ) === v ).length;
          const chip = Dom.el( "button" , {
            class: "btn btn-sm chip " + ( on ? "btn-primary" : "btn-light" ) ,
            text: ( v === "" ? Ui.t( "trials.filter_blank" ) : v ) + " (" + count + ")" ,
            attrs: { type: "button" , "aria-pressed": on ? "true" : "false" },
          } );
          chip.disabled = Ui.readOnly();
          chip.addEventListener( "click" , () => this.edit( Ui.t( "undo.trial_changed" ) , ( t ) => {
            const target = t.filters.find( ( r ) => r.column === row.column );
            target.values = on ? target.values.filter( ( x ) => x !== v ) : target.values.concat( [ v ] );
          } ) );
          wrap.appendChild( chip );
        } );
        const source = Ui.t( "trials.filter_source" ).replace( "{list}" , list.name || Ui.t( "lists.unnamed" ) ).replace( "{column}" , column.label || column.key );
        const help = row.values.length ? source : source + " " + Ui.t( "trials.filter_pick" );
        fields.push( Ui.field( "trials.filter_values" , wrap , { col: "col-md" , help: help } ) );
      }
      out.push( Ui.row( fields , "mt-1" ) );
    } );
    const unused = columns.filter( ( c ) => !rows.some( ( r ) => r.column === c.key ) );
    const footer = [];
    if ( rows.length && unused.length ) {
      footer.push( Ui.button( Ui.t( "trials.filter_add" ) , "plus" , () => this.edit( Ui.t( "undo.trial_changed" ) , ( t ) => {
        t.filters = t.filters.filter( ( r ) => columns.some( ( c ) => c.key === r.column ) ).concat( [ { column: unused[ 0 ].key , values: [] } ] );
      } ) , { small: true , editOnly: true } ) );
    }
    if ( rows.length ) {
      const drawn = Compile.itemsFor( tt , list ).length;
      footer.push( Dom.el( "span" , { class: "form-text ms-2" , text: Ui.t( "trials.filter_count" ).replace( "{count}" , drawn ).replace( "{total}" , list.items.length ) } ) );
    }
    if ( footer.length ) out.push( Dom.el( "div" , { class: "mt-2 d-flex align-items-center" , children: footer } ) );
    return out;
  },

  play( tt ) {
    RunDialog.open( {
      title: tt.name || Ui.t( "trials.unnamed" ),
      kind: "trial",
      build: ( options ) => Compile.trialPlans( Doc.doc , { id: Doc.id } , tt.id , this.previewItems[ tt.id ] || "" , options ),
    } );
  },

  // The phases as bars, as wide as their mean duration.
  strip( tt ) {
    const doc = Doc.doc;
    const strip = Dom.el( "div" , { class: "timeline-strip" } );
    const spans = tt.phases.map( ( p ) => Timing.span( p.duration , doc.scanner.tr ) );
    const total = spans.reduce( ( s , x ) => s + x.mean , 0 ) || 1;
    tt.phases.forEach( ( phase , i ) => {
      const bar = Dom.el( "div" , { class: "timeline-bar" + ( phase.duration.kind === "fixed" ? "" : " jittered" ) , attrs: { title: ( phase.name || "" ) + ": " + Timing.describe( spans[ i ] ) } , children: [
        Dom.el( "span" , { class: "timeline-label" , text: phase.name || "–" } ),
        Dom.el( "span" , { class: "timeline-sub" , text: Timing.describe( spans[ i ] ).split( " · " )[ 0 ] } ),
      ] } );
      bar.style.flexGrow = String( Math.max( spans[ i ].mean , total * 0.04 ) );
      bar.style.setProperty( "--bar" , tt.color );
      strip.appendChild( bar );
    } );
    return strip;
  },

  // Which key is right on this phase, so the Results screen can score it:
  // none, always the same key, or the key each value of a list column stands
  // for (answer: yes -> 1, no -> 2). Only the values this trial type can draw
  // are offered, so a filtered trial type shows only its own answers.
  expectedKey( tt , phase , list , key , editPhase ) {
    const want = phase.response.correct;
    const keys = phase.response.keys;
    const columns = list ? list.columns.filter( ( c ) => !Schema.isMediaColumn( c ) ) : [];
    const options = [ [ "" , Ui.t( "trials.expected_none" ) ] ]
      .concat( keys.map( ( k ) => [ "key:" + k , Ui.t( "trials.expected_always" ).replace( "{key}" , k ) ] ) )
      .concat( columns.map( ( c ) => [ "col:" + c.key , Ui.t( "trials.expected_column" ).replace( "{column}" , c.label || c.key ) ] ) );
    const current = want.column ? "col:" + want.column : want.key ? "key:" + want.key : "";
    const set = ( fn ) => editPhase( Ui.t( "undo.phase_changed" ) , ( p ) => fn( p.response.correct ) );
    const choose = Ui.select( current , options , ( v ) => set( ( c ) => {
      const [ kind , name ] = [ v.slice( 0 , 4 ) , v.slice( 4 ) ];
      c.column = kind === "col:" ? name : "";
      c.key = kind === "key:" ? name : "";
      if ( kind !== "col:" ) c.map = {};
    } ) , { key: key + ".expected" , small: true } );
    const parts = [ Ui.row( [ Ui.field( "trials.expected" , choose , { col: "col-md-6" , help: Ui.t( "trials.expected_help" ) } ) ] , "mt-1" ) ];
    if ( want.column && list ) {
      const values = Array.from( new Set( Compile.itemsFor( tt , list ).map( ( item ) => String( item.values[ want.column ] == null ? "" : item.values[ want.column ] ) ) ) ).sort().slice( 0 , 40 );
      const grid = Dom.el( "div" , { class: "expected-map d-flex flex-wrap gap-2" } );
      values.forEach( ( value ) => {
        const pick = Ui.select( want.map[ value ] || "" , [ [ "" , Ui.t( "trials.expected_not_scored" ) ] ].concat( keys.map( ( k ) => [ k , k ] ) ) , ( v ) => set( ( c ) => {
          if ( v ) c.map[ value ] = v;
          else delete c.map[ value ];
        } ) , { small: true } );
        pick.setAttribute( "aria-label" , Ui.t( "trials.expected_for" ).replace( "{value}" , value || "–" ) );
        grid.appendChild( Dom.el( "label" , { class: "expected-pair small d-flex align-items-center gap-1" , children: [
          Dom.el( "span" , { class: "text-truncate" , text: value || Ui.t( "trials.expected_empty" ) , attrs: { title: value } } ), Dom.el( "span" , { text: "→" } ), pick,
        ] } ) );
      } );
      const unscored = values.filter( ( v ) => !want.map[ v ] || !keys.includes( want.map[ v ] ) ).length;
      parts.push( values.length ? grid : Ui.muted( Ui.t( "trials.expected_no_values" ) ) );
      if ( unscored ) parts.push( Ui.muted( Ui.t( "trials.expected_unscored" ).replace( "{n}" , unscored ) , "mt-1" ) );
    } else if ( want.key && !keys.includes( want.key ) ) {
      parts.push( Ui.muted( Ui.t( "trials.expected_missing_key" ).replace( "{key}" , want.key ) ) );
    }
    return Dom.el( "div" , { children: parts } );
  },

  phaseCard( tt , phase , index , list , item ) {
    const doc = Doc.doc;
    const key = "ph." + phase.id;
    const editPhase = ( label , fn , options ) => this.edit( label , ( t ) => {
      const p = t.phases.find( ( x ) => x.id === phase.id );
      if ( p ) fn( p , t );
    } , options );
    const card = Dom.el( "div" , { class: "card phase-card mb-3" } );
    const body = Dom.el( "div" , { class: "card-body" } );

    const head = Dom.el( "div" , { class: "d-flex gap-2 align-items-center flex-wrap" } );
    const columns = Dom.el( "div" , { class: "row g-3" } );
    const inner = Dom.el( "div" , { class: "mt-2" , children: [ columns ] } );
    head.appendChild( Ui.folding( key , "" , [ inner ] , head ) );
    head.appendChild( Dom.el( "span" , { class: "phase-number" , text: String( index + 1 ) } ) );
    head.appendChild( Dom.el( "div" , { class: "flex-grow-1" , children: [ Ui.text( phase.name , ( v ) => editPhase( Ui.t( "undo.phase_renamed" ) , ( p ) => { p.name = v.trim(); } ) , { key: key + ".name" , placeholder: Ui.t( "trials.phase_name" ) } ) ] } ) );
    if ( !Doc.readOnly ) {
      head.appendChild( Ui.icon( "arrow-up" , Ui.t( "ui.move_up" ) , () => editPhase( Ui.t( "undo.phase_moved" ) , ( p , t ) => Ui.move( t.phases , t.phases.indexOf( p ) , -1 ) ) , { disabled: index === 0 } ) );
      head.appendChild( Ui.icon( "arrow-down" , Ui.t( "ui.move_down" ) , () => editPhase( Ui.t( "undo.phase_moved" ) , ( p , t ) => Ui.move( t.phases , t.phases.indexOf( p ) , 1 ) ) , { disabled: index === tt.phases.length - 1 } ) );
      head.appendChild( Ui.icon( "files" , Ui.t( "ui.duplicate" ) , () => editPhase( Ui.t( "undo.phase_added" ) , ( p , t ) => {
        const copy = JSON.parse( JSON.stringify( p ) );
        copy.id = Schema.uid( "ph" );
        copy.layers.forEach( ( l ) => { l.id = Schema.uid( "l" ); } );
        t.phases.splice( t.phases.indexOf( p ) + 1 , 0 , copy );
      } ) ) );
      head.appendChild( Ui.icon( "trash" , Ui.t( "ui.delete" ) , () => editPhase( Ui.t( "undo.phase_deleted" ) , ( p , t ) => t.phases.splice( t.phases.indexOf( p ) , 1 ) , { toast: true } ) , { variant: "btn-outline-danger" } ) );
    }
    body.appendChild( head );

    const left = Dom.el( "div" , { class: "col-xl-8" } );
    left.appendChild( this.durationEditor( phase , key , editPhase ) );
    if ( phase.duration.kind !== "fixed" ) left.appendChild( this.jitter( tt , phase ) );
    left.appendChild( Ui.check( phase.modelled , Ui.t( "trials.modelled" ) , ( v ) => editPhase( Ui.t( "undo.phase_changed" ) , ( p ) => { p.modelled = v; } ) , { key: key + ".modelled" , class: "mt-2" } ) );
    left.appendChild( Ui.row( [
      Ui.field( "trials.response_keys" , Ui.text( phase.response.keys.join( ", " ) , ( v ) => editPhase( Ui.t( "undo.phase_changed" ) , ( p ) => { p.response.keys = v.split( /[\s,]+/ ).filter( Boolean ); } ) , { key: key + ".keys" , placeholder: Ui.t( "trials.response_placeholder" ) , small: true } ) , { col: "col-md-6" , help: Ui.t( "trials.response_help" ) } ),
      phase.response.keys.length ? Dom.el( "div" , { class: "col-md-6" , children: [ Ui.check( phase.response.ends_phase , Ui.t( "trials.blank_after_response" ) , ( v ) => editPhase( Ui.t( "undo.phase_changed" ) , ( p ) => { p.response.ends_phase = v; } ) , { key: key + ".ends" } ) ] } ) : null,
    ] , "mt-1" ) );
    if ( phase.response.keys.length ) left.appendChild( this.expectedKey( tt , phase , list , key , editPhase ) );
    left.appendChild( Ui.heading( Ui.t( "trials.on_screen" ) , 4 , "mt-3" ) );
    left.appendChild( LayerEditor.render( {
      layers: phase.layers , list: list , key: key , item: item,
      edit: ( label , fn ) => editPhase( label , ( p ) => fn( p.layers ) ),
    } ) );
    const right = Dom.el( "div" , { class: "col-xl-4" } );
    const screen = Display.screen( doc.display.aspect );
    Display.preview( screen , doc , phase.layers , item , list , ( sha ) => Doc.mediaUrl( sha ) );
    right.appendChild( Dom.el( "div" , { class: "preview-sticky" , children: [ screen , Dom.el( "div" , { class: "small text-body-secondary mt-1" , text: item ? Ui.t( "trials.showing_item" ) + " " + Compile.itemLabel( item , list ) : Ui.t( "trials.no_item_preview" ) } ) ] } ) );
    columns.appendChild( left );
    columns.appendChild( right );
    body.appendChild( inner );
    card.appendChild( body );
    return card;
  },

  // A jittered phase's distribution of waits, folded away until asked for.
  jitter( tt , phase ) {
    const doc = Doc.doc;
    const rows = Tables.jitterRows( doc , phase.duration );
    const details = Dom.el( "details" , { class: "jitter-details mt-2" } );
    const open = this.openJitter && this.openJitter.has( phase.id );
    if ( open ) details.open = true;
    details.addEventListener( "toggle" , () => {
      this.openJitter = this.openJitter || new Set();
      if ( details.open ) this.openJitter.add( phase.id ); else this.openJitter.delete( phase.id );
      if ( details.open && !details.dataset.filled ) fill();
    } );
    details.appendChild( Dom.el( "summary" , { class: "small" , text: Ui.t( "trials.jitter_show" ) } ) );
    const fill = () => {
      details.dataset.filled = "1";
      if ( !rows.length ) {
        details.appendChild( Ui.muted( Ui.t( "trials.jitter_none" ) ) );
        return;
      }
      const geometric = phase.duration.kind === "geometric";
      const last = Timing.anticipatable( phase.duration , doc.scanner.tr );
      if ( last != null ) details.appendChild( Ui.muted( Ui.t( "trials.anticipatable" ).replace( "{pct}" , Tables.f( last * 100 , 1 ) ) , "mt-1" ) );
      const label = ( r ) => ( geometric ? Tables.f( r.wait ) : Tables.f( ( r.wait + r.to ) / 2 , 1 ) );
      const make = ( light , width ) => Charts.bars( {
        light: light , height: 170 , title: light ? Tables.jitter( doc , tt , phase ).title : "" ,
        bars: rows.map( ( r ) => ( { label: label( r ) , value: r.p * 100 } ) ),
        format: ( v ) => Charts.number( Math.round( v * 10 ) / 10 ) + "%" , xLabel: Ui.t( "trials.jitter_axis" ) , color: light ? null : tt.color,
      } , Math.max( 280 , width || 560 ) );
      details.appendChild( Charts.figure( make , "jitter-" + ( tt.name || "" ) + "-" + ( phase.name || "" ) ) );
      details.appendChild( Tables.view( Tables.jitter( doc , tt , phase ) , { class: "mt-2" } ) );
    };
    if ( open ) fill();
    return details;
  },

  // The predicted BOLD of each modelled phase over two trials back to back,
  // and how much each overlaps the next.
  responses( tt ) {
    const doc = Doc.doc;
    const card = Ui.section( Ui.t( "trials.responses" ) , [] , { help: Ui.t( "trials.responses_help" ) , fold: "trials.responses" } );
    const body = card.querySelector( ".card-body" );
    const result = Efficiency.trial( doc , tt , 2 );
    if ( !result.traces.length ) {
      body.appendChild( Ui.empty( Ui.t( "trials.responses_none" ) ) );
      return card;
    }
    const pct = ( x ) => ( x == null ? "–" : Tables.f( x * 100 , 1 ) + "%" );
    const share = ( o ) => pct( o.fraction ) + " · " + Tables.f( o.seconds , 1 ) + " s";
    const stats = Dom.el( "div" , { class: "stat-row mb-3" } );
    const stat = ( label , value , sub , tone ) => stats.appendChild( Dom.el( "div" , { class: "stat" + ( tone ? " stat-" + tone : "" ) , children: [
      Dom.el( "div" , { class: "stat-label" , text: label } ), Dom.el( "div" , { class: "stat-value" , text: value } ), Dom.el( "div" , { class: "stat-sub" , text: sub || "" } ),
    ] } ) );
    stat( Ui.t( "trials.resp_count" ) , String( result.traces.length ) , Ui.t( "trials.resp_count_sub" ) );
    stat( Ui.t( "trials.resp_period" ) , Tables.f( result.period , 1 ) + " s" , Ui.t( "trials.resp_period_sub" ) );
    if ( result.closestGap != null ) stat( Ui.t( "trials.resp_gap" ) , Tables.f( result.closestGap , 1 ) + " s" , Ui.t( "trials.resp_gap_sub" ) , result.closestGap < 2 ? "warn" : "" );
    if ( result.worstBleed != null ) stat( Ui.t( "trials.resp_bleed" ) , pct( result.worstBleed ) , Ui.t( "trials.resp_bleed_sub" ) , result.worstBleed > 0.5 ? "warn" : "" );
    stat( Ui.t( "trials.resp_carry" ) , pct( result.worstCarryover ) , Ui.t( "trials.resp_carry_sub" ) , result.worstCarryover > 0.25 ? "warn" : "" );
    stat( Ui.t( "trials.resp_earlier" ) , pct( result.worstFromEarlier ) , Ui.t( "trials.resp_earlier_sub" ) , result.worstFromEarlier > 0.5 ? "warn" : "" );
    stat( Ui.t( "trials.resp_next" ) , pct( result.worstIntoNext ) , Ui.t( "trials.resp_next_sub" ) , result.worstIntoNext > 0.25 ? "warn" : "" );
    stat( Ui.t( "trials.resp_span" ) , Tables.f( doc.hrf.span , 0 ) + " s" , Ui.t( "trials.resp_span_sub" ) );
    body.appendChild( stats );

    const responsesName = "responses-" + ( tt.name || tt.id );
    let shareTimer = 0;
    const plot = Charts.linePlot( Object.assign( this.responseSpec( doc , tt , result ) , {
      // The links' address shows the window last set, as a click downloads.
      onDraw: () => {
        window.clearTimeout( shareTimer );
        shareTimer = window.setTimeout( () => { if ( plot ) Charts.share( responsesName , () => plot.svg( true , true ) ); } , 800 );
      },
    } ) );
    body.appendChild( plot.element );
    body.appendChild( Charts.downloads( ( light ) => plot.svg( light , true ) , responsesName , ( file ) => Charts.figureAddress( file ) ) );
    body.appendChild( Ui.muted( Ui.t( "trials.responses_caption" ) , "mt-2" ) );
    // The working behind the shares, and what a jittered phase is drawn at,
    // folded away until opened (downloads carry the same lines).
    const working = this.calcLines( result ).concat( this.jitterLines( doc , tt , result ) );
    if ( working.length ) {
      body.appendChild( Dom.el( "details" , { class: "small mt-2" , children: [
        Dom.el( "summary" , { text: Ui.t( "trials.calc_summary" ) } ),
        Dom.el( "div" , { class: "text-body-secondary mt-1" , children: working.map( ( line ) => Dom.el( "div" , { text: line.text } ) ) } ),
      ] } ) );
    }
    const colors = Charts.palette().series;
    const table = {
      id: "responses-" + tt.id , title: Ui.t( "trials.responses_title" ).replace( "{name}" , tt.name ) ,
      columns: [ Ui.t( "trials.resp_col_phase" ) , Ui.t( "trials.resp_col_window" ) , Ui.t( "trials.resp_col_peak" ) , Ui.t( "trials.resp_col_value" ) , Ui.t( "trials.resp_col_bleed" ) , Ui.t( "trials.resp_col_carry" ) ,
        Ui.t( "trials.resp_col_response" ) , Ui.t( "trials.resp_col_earlier" ) , Ui.t( "trials.resp_col_next" ) ],
      rows: result.traces.map( ( x , i ) => [ { text: x.label , color: colors[ i % colors.length ] } , Tables.f( x.onset , 1 ) + "–" + Tables.f( x.onset + x.duration , 1 ) + " s" , Tables.f( x.peakTime , 1 ) + " s" , Tables.f( x.peak , 3 ) , pct( x.bleed ) , pct( x.carryover ) ,
        Tables.f( x.window.seconds , 1 ) + " s" , share( x.fromEarlier ) , share( x.intoNext ) ] ),
    };
    body.appendChild( Tables.view( table , { class: "mt-3" , toggle: plot } ) );
    // Who shares each response's window, phase by phase.
    if ( result.traces.length > 1 ) {
      body.appendChild( Ui.heading( Ui.t( "trials.resp_shared" ) , 4 , "mt-3" ) );
      body.appendChild( Ui.muted( Ui.t( "trials.resp_shared_help" ) ) );
      body.appendChild( Tables.view( {
        id: "responses-shared-" + tt.id , title: Ui.t( "trials.resp_shared_title" ).replace( "{name}" , tt.name ) ,
        columns: [ Ui.t( "trials.resp_col_phase" ) ].concat( result.traces.map( ( x ) => x.label ) ),
        rows: result.traces.map( ( x , i ) => [ { text: x.label , color: colors[ i % colors.length ] } ].concat( x.shared.map( ( f ) => pct( f ) ) ) ),
      } , { class: "mt-2" } ) );
    }
    return card;
  },

  // The "Predicted response" chart of one trial type (Charts.linePlot spec),
  // from result = Efficiency.trial( doc , tt , 2 ). The Trial types screen
  // draws it as it is; the Figure builder passes options:
  //   trim     shift the time axis so the first modelled phase starts at 0
  //            (Efficiency.leadIn), so the lead-in falls outside the view
  //   window   [ x0 , x1 ] the view opens on, in the shifted seconds
  //   y        [ lo , hi ] a fixed value range, shared between panels
  //   title    the exported title (default: "Predicted response: <name>")
  //   key      the chart's view key (default "resp." + id)
  //   notes    false: no numbers under the exported copy
  //   colorKey false: no legend row (curve names, shading) on the exported copy
  //   single   trial 1 alone: its own responses, phases and label; the
  //            trials around it only as dashed curves, with the shading
  //   calc     false: no lines working out the shares under the exported copy
  //   jitter   false: no line per jittered phase saying it is drawn at its mean
  responseSpec( doc , tt , result , options ) {
    const opts = options || {};
    const shift = opts.trim ? Efficiency.leadIn( result ) : 0;
    const at = ( x ) => Math.round( ( x - shift ) * 1000 ) / 1000;
    const vlines = [];
    for ( let r = 0; r < ( opts.single ? 1 : result.repeats ); r += 1 ) vlines.push( { x: at( r * result.period ) , label: Ui.t( "trials.resp_trial" ).replace( "{n}" , r + 1 ) , bottom: true } );
    const oneTrial = Efficiency.oneTrialWindow( result , doc.hrf );
    const spec = {
      key: opts.key || "resp." + tt.id , t: result.t.map( at ) , height: 260 , zoom: true , legend: true ,
      title: opts.title != null ? opts.title : Ui.t( "trials.responses_title" ).replace( "{name}" , tt.name || "" ),
      series: result.traces.map( ( x ) => ( { label: x.label , values: opts.single ? result.t.map( ( s ) => Hrf.boxcar( s , x.onset , x.duration , doc.hrf ) ) : x.values } ) ),
      bands: [].concat( ...result.traces.map( ( x , i ) => x.windows.slice( 0 , opts.single ? 1 : undefined ).map( ( w ) => ( { x0: at( w[ 0 ] ) , x1: at( w[ 1 ] ) , series: i , opacity: 0.13 } ) ) ) ),
      markers: result.traces.map( ( x , i ) => ( { x: at( x.peakTime ) , y: x.values[ Math.round( x.peakTime * 10 ) ] , series: i , label: Tables.f( x.peakTime - shift , 1 ) + " s" } ) ),
      vlines: vlines,
      // The trials before and after the drawn ones, dashed: the neighbours
      // the shading and the numbers count (the trial before trial 1, too).
      ghosts: Efficiency.neighbourCurves( result , doc.hrf , opts.single ? 1 : result.repeats ).map( ( c ) => ( { values: c.values , series: c.j } ) ),
      // The time each response shares with earlier ones and with later
      // trials', shaded as on the trial figure: trial 1 only, the trial the
      // numbers under the chart describe (a later trial's "earlier" fill
      // would lie on top of trial 1's "later" fill). Trial 1 sits among the
      // trials of a run, so the trial before it counts too.
      areas: [].concat( ...Efficiency.responseFills( result , doc.hrf ).filter( ( f ) => f.r === 0 ).map( ( f ) => [
        { values: f.earlier , color: { light: Figures.SHADE.light.earlier , dark: Figures.SHADE.dark.earlier } , series: f.j },
        { values: f.next , color: { light: Figures.SHADE.light.next , dark: Figures.SHADE.dark.next } , series: f.j },
      ] ) ).filter( ( a ) => a.values.some( ( v ) => v !== 0 ) ),
      keys: [
        { label: Ui.t( "figures.hrf_earlier" ) , color: { light: Figures.SHADE.light.earlier , dark: Figures.SHADE.dark.earlier } },
        { label: Ui.t( "figures.hrf_next" ) , color: { light: Figures.SHADE.light.next , dark: Figures.SHADE.dark.next } },
        { label: Ui.t( "trials.resp_neighbours" ) , dash: true },
      ],
      // The figure's numbers, one line per phase, under a downloaded copy.
      notes: opts.notes === false ? [] : result.traces.map( ( trace , j ) => ( { series: j , text: Ui.t( "figures.hrf_row" )
        .replace( "{phase}" , trace.label )
        .replace( "{window}" , Charts.number( Math.round( trace.window.seconds * 10 ) / 10 ) )
        .replace( "{earlier}" , Charts.number( Math.round( trace.fromEarlier.fraction * 1000 ) / 10 ) ).replace( "{es}" , Charts.number( Math.round( trace.fromEarlier.seconds * 10 ) / 10 ) )
        .replace( "{next}" , Charts.number( Math.round( trace.intoNext.fraction * 1000 ) / 10 ) ).replace( "{ns}" , Charts.number( Math.round( trace.intoNext.seconds * 10 ) / 10 ) ) } ) )
        .concat( opts.calc === false ? [] : this.calcLines( result ) )
        .concat( opts.jitter === false ? [] : this.jitterLines( doc , tt , result ) ),
      // Trial 1 and the start of the next, so its responses peak in view,
      // out to where trial 1's last response window ends (its shading too).
      buttons: [ { text: Ui.t( "trials.resp_one_trial" ) , icon: "crop" , run: ( view ) => {
        view.x0 = 0;
        view.x1 = at( oneTrial[ 1 ] );
      } } ],
    };
    if ( opts.window ) spec.window = opts.window;
    if ( opts.y ) spec.y = opts.y;
    if ( opts.colorKey === false ) spec.colorKey = false;
    return spec;
  },

  // How each phase's shares are worked out, as lines of text ({ text,
  // series }): a heading, then per modelled phase its window and the time
  // its response is above OVERLAP_LEVEL, and each share divided out both
  // ways (by the window the numbers use, and by that time above).
  calcLines( result ) {
    if ( !result.traces.length ) return [];
    const n = ( x ) => Charts.number( Math.round( x * 10 ) / 10 );
    const pct = ( part , whole ) => Charts.number( whole > 0 ? Math.round( part / whole * 1000 ) / 10 : 0 );
    const level = Math.round( Efficiency.OVERLAP_LEVEL * 100 );
    const out = [ { text: Ui.t( "trials.calc_head" ).replace( /\{level\}/g , level ) } ];
    result.traces.forEach( ( x , j ) => {
      const w = x.window.seconds;
      const up = x.present.seconds;
      out.push( { series: j , text: Ui.t( "trials.calc_row" ).replace( "{phase}" , x.label ).replace( "{window}" , n( w ) ).replace( /\{level\}/g , level )
        .replace( "{rise}" , n( x.present.from ) ).replace( "{present}" , n( up ) ) } );
      [ [ "trials.calc_earlier" , x.fromEarlier.seconds ] , [ "trials.calc_later" , x.intoNext.seconds ] ].forEach( ( [ key , sec ] ) => {
        out.push( { text: Ui.t( key ).replace( /\{s\}/g , n( sec ) ).replace( "{window}" , n( w ) ).replace( "{pct}" , pct( sec , w ) )
          .replace( "{present}" , n( up ) ).replace( "{pctp}" , pct( sec , up ) ).replace( /\{level\}/g , level ) } );
      } );
    } );
    return out;
  },

  // A line per jittered phase: the chart draws it at its mean duration, so
  // the numbers are for that duration, not an average over the draws.
  jitterLines( doc , tt , result ) {
    const n = ( x ) => Charts.number( Math.round( x * 100 ) / 100 );
    return tt.phases.map( ( phase , i ) => ( { phase: phase , span: Timing.span( phase.duration , doc.scanner.tr ) , mean: result.spans[ i ] } ) )
      .filter( ( x ) => x.phase.duration.kind !== "fixed" )
      .map( ( x ) => ( { text: Ui.t( "trials.jitter_row" ).replace( "{phase}" , x.phase.name || Ui.t( "trials.unnamed_phase" ) )
        .replace( "{kind}" , Ui.t( "settings.jitter_mode_" + x.phase.duration.kind ) ).replace( "{min}" , n( x.span.min ) ).replace( "{max}" , n( x.span.max ) )
        .replace( "{mean}" , n( x.mean ) ) } ) );
  },

  durationEditor( phase , key , editPhase ) {
    const doc = Doc.doc;
    const d = phase.duration;
    const set = ( field ) => ( v ) => editPhase( Ui.t( "undo.duration_changed" ) , ( p ) => { p.duration[ field ] = v; } );
    // "Design jitter" follows doc.jitter (normalise copies it in); the others
    // are this phase's own.
    const kinds = [ [ "fixed" , Ui.t( "trials.kind_fixed" ) ] , [ "inherit" , Ui.t( "trials.kind_inherit" ).replace( "{mode}" , Ui.t( "settings.jitter_mode_" + doc.jitter.mode ) ) ] ]
      .concat( Schema.JITTER_MODES.map( ( k ) => [ k , Ui.t( "trials.kind_" + k ) ] ) );
    const fields = [ Ui.field( "trials.duration" , Ui.select( d.inherit ? "inherit" : d.kind , kinds , ( v ) => editPhase( Ui.t( "undo.duration_changed" ) , ( p ) => {
      const kind = v === "inherit" ? doc.jitter.mode : v;
      // A geometric steps in whole TRs, so give it two rungs above the old
      // value; ±1 s would leave it nothing to vary over at most TRs.
      if ( kind === "geometric" && p.duration.kind === "fixed" ) {
        p.duration.min = p.duration.value;
        p.duration.max = Timing.round4( p.duration.value + 2 * doc.scanner.tr );
      } else if ( kind !== "fixed" && p.duration.kind === "fixed" ) {
        p.duration.min = Math.max( 0 , p.duration.value - 1 );
        p.duration.max = p.duration.value + 1;
      }
      p.duration.kind = kind;
      p.duration.inherit = v === "inherit";
    } ) , { small: true , key: key + ".kind" } ) , { col: "col-6 col-md-3" } ) ];
    const n = ( labelKey , field , extra ) => Ui.field( labelKey , Ui.number( d[ field ] , set( field ) , Object.assign( { key: key + "." + field , min: 0 , step: 0.1 , small: true } , extra ) ) , { col: "col-6 col-md-2" } );
    if ( d.kind === "fixed" ) {
      fields.push( n( "trials.seconds" , "value" ) );
    } else {
      fields.push( n( "trials.min" , "min" ) );
      fields.push( n( "trials.max" , "max" ) );
      if ( d.kind === "geometric" && !d.inherit ) {
        fields.push( n( "trials.p" , "p" , { min: 0.02 , max: 0.98 , step: 0.05 } ) );
        fields.push( n( "trials.cap" , "cap_trs" , { min: 0 , step: 1 } ) );
      }
      if ( d.kind === "exponential" && !d.inherit ) fields.push( n( "trials.scale" , "scale" , { min: 0.05 , max: 5 , step: 0.05 } ) );
      if ( d.kind === "uniform" || d.kind === "exponential" ) {
        fields.push( Dom.el( "div" , { class: "col-6 col-md-3" , children: [ Ui.check( d.snap_to_tr , Ui.t( "trials.snap" ) , set( "snap_to_tr" ) , { key: key + ".snap" } ) ] } ) );
      }
    }
    const wrap = Dom.el( "div" , { children: [ Ui.row( fields ) ] } );
    const span = Timing.span( d , doc.scanner.tr );
    let note = Timing.describe( span );
    if ( d.kind === "geometric" ) {
      const g = Timing.geometric( d , doc.scanner.tr );
      const steps = g.probs.map( ( p , k ) => Timing.round4( d.min + k * doc.scanner.tr ) + " s (" + Math.round( p * 100 ) + "%)" );
      note = Ui.t( "trials.geometric_steps" ).replace( "{tr}" , doc.scanner.tr ) + " " + steps.join( ", " );
    }
    wrap.appendChild( Dom.el( "div" , { class: "form-text" , text: note } ) );
    return wrap;
  },
};
