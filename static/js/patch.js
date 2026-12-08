// JSON Patch (RFC 6902) between two plain JSON values, so a save sends only
// what changed instead of the whole document (see Doc.save and
// POST /api/experiments/{id}/patch). Patch.diff( before , after ) gives ops
// that turn before into after; Patch.apply runs them, for checking.
//
// Both values must be plain JSON (what JSON.parse returns). Arrays are
// compared by trimming the equal start and end; what is left in between is
// compared element by element when it kept its length, otherwise removed and
// added.
const Patch = {
  pointer( parts ) {
    return parts.map( ( part ) => "/" + String( part ).replace( /~/g , "~0" ).replace( /\//g , "~1" ) ).join( "" );
  },

  kind( value ) {
    if ( Array.isArray( value ) ) return "array";
    if ( value === null ) return "null";
    return typeof value;
  },

  equal( a , b ) {
    if ( a === b ) return true;
    const kind = this.kind( a );
    if ( kind !== this.kind( b ) ) return false;
    if ( kind === "array" ) {
      if ( a.length !== b.length ) return false;
      for ( let i = 0 ; i < a.length ; i += 1 ) if ( !this.equal( a[ i ] , b[ i ] ) ) return false;
      return true;
    }
    if ( kind === "object" ) {
      const keys = Object.keys( a );
      if ( keys.length !== Object.keys( b ).length ) return false;
      return keys.every( ( key ) => Object.prototype.hasOwnProperty.call( b , key ) && this.equal( a[ key ] , b[ key ] ) );
    }
    return false;
  },

  diff( before , after ) {
    const ops = [];
    this.walk( before , after , [] , ops );
    return ops;
  },

  walk( before , after , parts , ops ) {
    if ( this.equal( before , after ) ) return;
    const kind = this.kind( before );
    if ( parts.length > 0 && kind !== this.kind( after ) ) {
      ops.push( { op: "replace" , path: this.pointer( parts ) , value: after } );
      return;
    }
    if ( kind === "object" ) {
      Object.keys( before ).forEach( ( key ) => {
        if ( !Object.prototype.hasOwnProperty.call( after , key ) ) ops.push( { op: "remove" , path: this.pointer( parts.concat( key ) ) } );
      } );
      Object.keys( after ).forEach( ( key ) => {
        if ( Object.prototype.hasOwnProperty.call( before , key ) ) this.walk( before[ key ] , after[ key ] , parts.concat( key ) , ops );
        else ops.push( { op: "add" , path: this.pointer( parts.concat( key ) ) , value: after[ key ] } );
      } );
      return;
    }
    if ( kind === "array" ) {
      this.walkArray( before , after , parts , ops );
      return;
    }
    if ( parts.length === 0 ) throw new Error( "Patch.diff needs two objects or two arrays at the top" );
    ops.push( { op: "replace" , path: this.pointer( parts ) , value: after } );
  },

  walkArray( before , after , parts , ops ) {
    let start = 0;
    while ( start < before.length && start < after.length && this.equal( before[ start ] , after[ start ] ) ) start += 1;
    let end = 0;
    while ( end < before.length - start && end < after.length - start
      && this.equal( before[ before.length - 1 - end ] , after[ after.length - 1 - end ] ) ) end += 1;
    const removed = before.length - start - end;
    const added = after.length - start - end;
    if ( removed === added ) {
      for ( let i = start ; i < start + added ; i += 1 ) this.walk( before[ i ] , after[ i ] , parts.concat( i ) , ops );
      return;
    }
    for ( let i = 0 ; i < removed ; i += 1 ) ops.push( { op: "remove" , path: this.pointer( parts.concat( start ) ) } );
    for ( let i = 0 ; i < added ; i += 1 ) ops.push( { op: "add" , path: this.pointer( parts.concat( start + i ) ) , value: after[ start + i ] } );
  },

  // The reverse of pointer(), and a plain apply, for the checks.
  parse( path ) {
    return path === "" ? [] : path.slice( 1 ).split( "/" ).map( ( part ) => part.replace( /~1/g , "/" ).replace( /~0/g , "~" ) );
  },

  apply( value , ops ) {
    const result = JSON.parse( JSON.stringify( value ) );
    ops.forEach( ( op ) => {
      const parts = this.parse( op.path );
      const last = parts.pop();
      let node = result;
      parts.forEach( ( part ) => { node = node[ Array.isArray( node ) ? Number( part ) : part ]; } );
      if ( Array.isArray( node ) ) {
        const index = last === "-" ? node.length : Number( last );
        if ( op.op === "remove" ) node.splice( index , 1 );
        else if ( op.op === "add" ) node.splice( index , 0 , op.value );
        else node[ index ] = op.value;
      } else if ( op.op === "remove" ) {
        delete node[ last ];
      } else {
        node[ last ] = op.value;
      }
    } );
    return result;
  },
};
