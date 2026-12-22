'use client';

import { useState, useEffect, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2, Plus, Table2, ChevronRight, ArrowLeft, Search, Check, Pencil, X, MoreVertical } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { PageHeader } from '@/components/ui/PageHeader';
import { matrixProgress, openCells } from '@/lib/matrixStats';
import { Button } from '@/components/ui/Button';
import { ProductionGridBoard } from '@/components/projects/ProductionGrid';
import { customAlert, customConfirm, customPrompt } from '@/lib/dialog';
import { useContextMenu, type MenuItem } from '@/lib/contexts/ContextMenuContext';

import { useAppData } from '@/lib/contexts/AppDataContext';

function MatricesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { 
    matrices, 
    completedMatrices, 
    artists, 
    matricesLoading: isLoading, 
    matricesError,
    fetchMatrices, 
    fetchArtists,
    setMatrices, 
    setCompletedMatrices 
  } = useAppData();

  const [showCompleted, setShowCompleted] = useState(false);
  const [activeMatrix, setActiveMatrixState] = useState<{ id: string; name: string; artistId: string; artistName: string } | null>(null);
  const [searchTermQuery, setSearchTermQuery] = useState('');

  const setActiveMatrix = (m: { id: string; name: string; artistId: string; artistName: string } | null) => {
    setActiveMatrixState(m);
    if (typeof window !== 'undefined') {
      if (m) {
        const newUrl = `/matrices?id=${encodeURIComponent(m.id)}&artist=${encodeURIComponent(m.artistId)}`;
        window.history.replaceState(null, '', newUrl);
      } else {
        window.history.replaceState(null, '', '/matrices');
      }
    }
  };
  
  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newMatrixName, setNewMatrixName] = useState('');
  const [selectedArtistId, setSelectedArtistId] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [isArtistDropdownOpen, setIsArtistDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsModalOpen(false);
    };
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsArtistDropdownOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const fetchData = async () => {
    await Promise.all([
      fetchMatrices(true),
      fetchArtists(true)
    ]);
  };

  useEffect(() => {
    const directId = searchParams.get('id');
    const directArtist = searchParams.get('artist');
    if (!directId) return;

    const allMatricesList = [...matrices, ...completedMatrices];
    const found = allMatricesList.find(m => m.id === directId);
    if (found) {
      setActiveMatrixState(prev => {
        if (prev?.id === found.id && prev?.name === found.name && prev?.artistId === found.artistId) {
          return prev;
        }
        return {
          id: found.id,
          name: found.name,
          artistId: found.artistId,
          artistName: found.artistName
        };
      });
    } else if (directArtist) {
      fetch(`/api/artists/${directArtist}/matrices`)
        .then(r => r.json())
        .then(data => {
          const specific = (data.matrices || []).find((m: any) => m.id === directId);
          if (specific) {
            setActiveMatrixState(prev => {
              if (prev?.id === specific.id && prev?.name === specific.name && prev?.artistId === directArtist) {
                return prev;
              }
              return {
                id: specific.id,
                name: specific.name,
                artistId: directArtist,
                artistName: specific.artistName || 'Artista'
              };
            });
          }
        })
        .catch(err => console.error('Direct link fetch error:', err));
    }
  }, [searchParams, matrices, completedMatrices]);

  const handleCreateMatrix = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMatrixName.trim()) {
      customAlert('Por favor, escribe un nombre para la matriz');
      return;
    }

    let finalArtistId = selectedArtistId;
    let finalArtistName = '';

    if (!finalArtistId) {
      if (searchTerm.trim()) {
        setIsSubmitting(true);
        try {
          const artistRes = await fetch('/api/artists', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: searchTerm.trim() })
          });
          if (artistRes.ok) {
            const newArtist = await artistRes.json();
            finalArtistId = newArtist.id;
            finalArtistName = newArtist.name;
          } else {
            const err = await artistRes.json();
            customAlert(`Error al crear nuevo artista: ${err.error}`);
            setIsSubmitting(false);
            return;
          }
        } catch (err: any) {
          customAlert(`Error al crear artista: ${err.message}`);
          setIsSubmitting(false);
          return;
        }
      } else {
        customAlert('Por favor, selecciona o escribe el nombre de un artista');
        return;
      }
    } else {
      finalArtistName = artists.find(a => a.id === finalArtistId)?.name || 'Desconocido';
    }

    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/artists/${finalArtistId}/matrices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newMatrixName.trim() })
      });
      
      if (res.ok) {
        const result = await res.json();
        setNewMatrixName('');
        setSelectedArtistId('');
        setSearchTerm('');
        setIsModalOpen(false);
        await fetchData();
        customAlert('Matriz creada y asignada con éxito');
        
        if (result.matrix) {
          setActiveMatrix({
            id: result.matrix.id,
            name: result.matrix.name,
            artistId: finalArtistId,
            artistName: finalArtistName
          });
        }
      } else {
        const err = await res.json();
        customAlert(`Error al crear la matriz: ${err.error || 'Inténtalo de nuevo'}`);
      }
    } catch (e: any) {
      console.error(e);
      customAlert(`Error: ${e.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteMatrix = async (artistId: string, matrixId: string) => {
    if (!await customConfirm('¿Seguro que quieres eliminar esta matriz por completo?')) return;
    try {
      const res = await fetch(`/api/artists/${artistId}/matrices/${matrixId}`, { method: 'DELETE' });
      if (res.ok) {
        if (activeMatrix && activeMatrix.id === matrixId) {
          setActiveMatrix(null);
        }
        await fetchData();
        customAlert('Matriz eliminada correctamente');
      } else {
        customAlert('Error al eliminar la matriz');
      }
    } catch (e) {
      customAlert('Error de conexión al eliminar la matriz');
    }
  };

  const handleRenameMatrix = async (artistId: string, matrixId: string, currentName: string) => {
    const newName = await customPrompt('Introduce el nuevo nombre para la matriz:', currentName, 'Renombrar Matriz');
    if (!newName || newName === currentName) return;
    
    // Optimistic Update
    setMatrices(prev => prev.map(m => m.id === matrixId ? { ...m, name: newName } : m));
    setCompletedMatrices(prev => prev.map(m => m.id === matrixId ? { ...m, name: newName } : m));
    if (activeMatrix && activeMatrix.id === matrixId) {
      setActiveMatrix({ ...activeMatrix, name: newName });
    }

    try {
      const res = await fetch(`/api/artists/${artistId}/matrices/${matrixId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName })
      });
      if (!res.ok) {
        throw new Error('Error al renombrar la matriz');
      }
    } catch (e) {
      customAlert('Error de conexión al renombrar la matriz');
      fetchData(); // revert
    }
  };

  const { showMenu } = useContextMenu();

  const handleToggleStatus = async (artistId: string, matrixId: string, isCurrentlyCompleted: boolean) => {
    const newStatus = isCurrentlyCompleted ? 'active' : 'completed';
    
    // Optimistic Update
    if (isCurrentlyCompleted) {
      const m = completedMatrices.find(x => x.id === matrixId);
      if (m) {
        setCompletedMatrices(prev => prev.filter(x => x.id !== matrixId));
        setMatrices(prev => [...prev, { ...m, forceStatus: newStatus }]);
      }
    } else {
      const m = matrices.find(x => x.id === matrixId);
      if (m) {
        setMatrices(prev => prev.filter(x => x.id !== matrixId));
        setCompletedMatrices(prev => [...prev, { ...m, forceStatus: newStatus }]);
      }
    }

    try {
      const res = await fetch(`/api/artists/${artistId}/matrices/${matrixId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forceStatus: newStatus })
      });
      if (!res.ok) throw new Error('Error updating status');
    } catch (e) {
      customAlert('Error al cambiar el estado de la matriz');
      fetchData(); // revert
    }
  };

  const handleDuplicateMatrix = async (artistId: string, matrixId: string, currentName: string) => {
    const newName = await customPrompt('Nombre de la nueva matriz (plantilla):', `${currentName} (Copia)`, 'Duplicar Matriz');
    if (!newName) return;
    
    try {
      const res = await fetch(`/api/artists/${artistId}/matrices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName, duplicateFromId: matrixId })
      });
      if (res.ok) {
        await fetchData();
        customAlert('Matriz duplicada con éxito. Se ha copiado la estructura.');
      } else {
        customAlert('Error al duplicar la matriz');
      }
    } catch (e) {
      customAlert('Error de red al duplicar la matriz');
    }
  };

  const handleCopyLink = (artistId: string, matrixId: string) => {
    const url = `${window.location.origin}/matrices?id=${matrixId}&artist=${artistId}`;
    navigator.clipboard.writeText(url);
    customAlert('Enlace directo a la matriz copiado al portapapeles');
  };

  const getMatrixMenuItems = (matrix: any, isCompleted: boolean): MenuItem[] => [
    {
      label: 'Abrir Matriz',
      icon: 'Table2',
      action: () => setActiveMatrix({
        id: matrix.id,
        name: matrix.name,
        artistId: matrix.artistId,
        artistName: matrix.artistName
      }),
    },
    {
      label: 'Duplicar Matriz',
      icon: 'Copy',
      action: () => handleDuplicateMatrix(matrix.artistId, matrix.id, matrix.name),
    },
    {
      label: 'Copiar Enlace',
      icon: 'Link',
      action: () => handleCopyLink(matrix.artistId, matrix.id),
    },
    {
      label: 'Renombrar',
      icon: 'Pencil',
      action: () => handleRenameMatrix(matrix.artistId, matrix.id, matrix.name),
    },
    {
      label: isCompleted ? 'Marcar como Activa' : 'Marcar como Completada',
      icon: isCompleted ? 'RotateCcw' : 'CheckCircle2',
      className: isCompleted ? 'text-info hover:bg-info/10 hover:text-info' : 'text-success hover:bg-success/10 hover:text-success',
      iconClassName: isCompleted ? 'text-info' : 'text-success',
      action: () => handleToggleStatus(matrix.artistId, matrix.id, isCompleted),
    },
    { separator: true },
    {
      label: 'Eliminar',
      icon: 'Trash2',
      variant: 'danger',
      className: 'text-error hover:bg-error/10 hover:text-error',
      iconClassName: 'text-error',
      action: () => handleDeleteMatrix(matrix.artistId, matrix.id),
    }
  ];

  const handleMatrixContextMenu = (e: React.MouseEvent, matrix: any, isCompleted: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    showMenu(e.clientX, e.clientY, getMatrixMenuItems(matrix, isCompleted));
  };

  const handleMatrixMenuButtonClick = (e: React.MouseEvent, matrix: any, isCompleted: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    showMenu(rect.left, rect.bottom + 5, getMatrixMenuItems(matrix, isCompleted));
  };

  if (isLoading && !activeMatrix && matrices.length === 0 && completedMatrices.length === 0) {
    return (
      <div className="flex justify-center items-center h-96">
        <Loader2 className="w-8 h-8 animate-spin text-accent" />
      </div>
    );
  }

  if (activeMatrix) {
    return (
      <div className="space-y-5 animate-fade-in pb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <Button 
              variant="ghost" 
              size="sm" 
              onClick={() => setActiveMatrix(null)} 
              className="text-text-secondary hover:text-text-primary px-2.5 h-8 text-xs shrink-0"
            >
              <ArrowLeft className="w-4 h-4 mr-1.5" />
              Matrices
            </Button>
            <ChevronRight className="w-3.5 h-3.5 text-text-secondary/50 shrink-0 hidden sm:block" />
            <span 
              className="text-xs text-text-secondary font-medium px-2 py-0.5 bg-surface border border-border rounded cursor-pointer hover:bg-accent/10 hover:text-accent hover:border-accent/30 transition-colors shrink-0"
              onClick={() => router.push(`/artists/${activeMatrix.artistId}`)}
              title="Ir al perfil del artista"
            >
              {activeMatrix.artistName}
            </span>
          </div>

          <div 
            className="flex items-center gap-2 group/title cursor-pointer hover:bg-surface border border-transparent hover:border-border px-2 py-1 rounded transition-all min-w-0" 
            onClick={() => handleRenameMatrix(activeMatrix.artistId, activeMatrix.id, activeMatrix.name)}
            title="Renombrar Matriz"
          >
            <h2 className="font-bold text-text-primary text-lg sm:text-xl truncate">{activeMatrix.name}</h2>
            <Pencil className="w-3.5 h-3.5 text-text-secondary opacity-0 group-hover/title:opacity-100 transition-opacity shrink-0" />
          </div>
        </div>
        
        <div className="glass rounded-xl p-3 md:p-6 border border-border overflow-x-auto custom-scrollbar w-full relative">
          <ProductionGridBoard 
            artistId={activeMatrix.artistId} 
            matrixId={activeMatrix.id} 
            matrixName={activeMatrix.name} 
            artistName={activeMatrix.artistName}
          />
        </div>
      </div>
    );
  }

  const normalize = (s: string) => s?.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") || "";
  const query = normalize(searchTermQuery.trim());

  const filteredMatrices = matrices.filter(m => 
    !query || 
    normalize(m.name).includes(query) || 
    normalize(m.artistName).includes(query)
  );

  const filteredCompleted = completedMatrices.filter(m => 
    !query || 
    normalize(m.name).includes(query) || 
    normalize(m.artistName).includes(query)
  );

  const renderCard = (m: any, isCompleted: boolean) => {
    const progress = matrixProgress(m);
    const open = () => setActiveMatrix({ id: m.id, name: m.name, artistId: m.artistId, artistName: m.artistName });
    const nextDue = isCompleted ? undefined : openCells(m).map(c => c.dueDate?.slice(0, 10)).filter((d): d is string => !!d).sort()[0];
    const overdue = !!nextDue && nextDue < format(new Date(), 'yyyy-MM-dd');
    return (
      <div
        key={m.id}
        data-context="ignore"
        onContextMenu={(e) => handleMatrixContextMenu(e, m, isCompleted)}
        className="relative rounded-2xl border border-border bg-surface-elevated hover:border-accent/50 transition-colors"
      >
        <button type="button" onClick={open} className="w-full text-left p-4 pr-12 rounded-2xl">
          <h3 className="font-bold text-text-primary truncate">{m.name}</h3>
          <p className="text-xs text-text-secondary mt-0.5 truncate">{m.artistName}</p>
          <div className="mt-4 h-1.5 rounded-full bg-border/60 overflow-hidden">
            <div className={`h-full rounded-full ${isCompleted ? 'bg-success' : 'bg-accent'}`} style={{ width: `${isCompleted ? 100 : progress.percent}%` }} />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-xs text-text-secondary">
            <span>{progress.total ? `${progress.done} de ${progress.total} fases` : 'Sin fases todavía'} · {progress.songs} {progress.songs === 1 ? 'fila' : 'filas'}</span>
            {isCompleted ? <span className="font-semibold text-success">Terminada</span>
              : nextDue ? <span className={`font-semibold ${overdue ? 'text-error' : 'text-warning'}`}>{overdue ? 'Venció' : 'Vence'} el {format(parseISO(nextDue), 'd MMM', { locale: es })}</span>
              : <span className="font-semibold tabular-nums">{progress.percent} %</span>}
          </div>
        </button>
        <button
          type="button"
          onClick={(e) => handleMatrixMenuButtonClick(e, m, isCompleted)}
          className="absolute top-3 right-3 w-9 h-9 inline-flex items-center justify-center rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface"
          aria-label={`Opciones de ${m.name}`}
        >
          <MoreVertical className="w-4 h-4" />
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-5 animate-fade-in pb-6">
      <PageHeader
        title="Matrices"
        description={`${matrices.length} ${matrices.length === 1 ? 'activa' : 'activas'}${completedMatrices.length ? ` · ${completedMatrices.length} ${completedMatrices.length === 1 ? 'terminada' : 'terminadas'}` : ''}`}
        actions={<Button onClick={() => setIsModalOpen(true)} className="gap-2"><Plus className="w-4 h-4" /> Nueva matriz</Button>}
      />

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-secondary pointer-events-none" />
        <input
          type="text"
          placeholder="Buscar matriz o artista…"
          value={searchTermQuery}
          onChange={(e) => setSearchTermQuery(e.target.value)}
          className="w-full h-11 md:h-10 bg-surface-elevated border border-border rounded-xl pl-9 pr-9 text-sm focus:outline-none focus:border-accent"
        />
        {searchTermQuery && (
          <button type="button" onClick={() => setSearchTermQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-text-secondary" aria-label="Borrar búsqueda"><X className="w-4 h-4" /></button>
        )}
      </div>

      {matricesError && matrices.length === 0 && completedMatrices.length === 0 ? (
        <div className="py-12 text-center rounded-2xl border border-border bg-surface-elevated">
          <p className="text-sm text-text-secondary mb-3">No se pudieron cargar las matrices.</p>
          <Button variant="outline" size="sm" onClick={() => fetchMatrices(true)}>Reintentar</Button>
        </div>
      ) : filteredMatrices.length === 0 ? (
        <div className="py-12 px-4 text-center rounded-2xl border border-dashed border-border">
          <Table2 className="w-8 h-8 mx-auto mb-3 text-text-secondary/50" />
          <p className="font-medium text-text-primary">{query ? `Ninguna matriz activa coincide con «${searchTermQuery}»` : 'No hay matrices activas'}</p>
          {!query && <p className="text-sm text-text-secondary mt-1">Crea una para organizar grabación, mezcla y máster canción a canción.</p>}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">{filteredMatrices.map((m: any) => renderCard(m, false))}</div>
      )}

      {filteredCompleted.length > 0 && (
        <section>
          <button type="button" onClick={() => setShowCompleted(!showCompleted)} aria-expanded={showCompleted} className="flex items-center gap-2 text-sm font-semibold text-text-secondary hover:text-text-primary mb-3">
            <ChevronRight className={`w-4 h-4 transition-transform ${showCompleted ? 'rotate-90' : ''}`} />
            Terminadas ({filteredCompleted.length})
          </button>
          {showCompleted && <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">{filteredCompleted.map((m: any) => renderCard(m, true))}</div>}
        </section>
      )}

      {/* Modal Nueva Matriz */}
      {isModalOpen && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => setIsModalOpen(false)}
        >
          <div 
            className="glass w-full max-w-md rounded-xl border border-border p-6 shadow-2xl animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-xl font-bold text-text-primary mb-4 flex items-center gap-2">
              <Table2 className="w-5 h-5 text-accent" />
              Nueva matriz
            </h2>
            
            <form onSubmit={handleCreateMatrix} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                  Nombre
                </label>
                <input 
                  type="text" 
                  className="w-full bg-surface border border-border rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-accent"
                  placeholder="Ej: Álbum 2026, Single de Verano..."
                  value={newMatrixName}
                  onChange={(e) => setNewMatrixName(e.target.value)}
                  disabled={isSubmitting}
                />
              </div>
              
              <div>
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1.5">
                  Artista
                </label>
                
                {/* Custom Searchable Combobox */}
                <div className="relative" ref={dropdownRef}>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-secondary" />
                    <input 
                      type="text" 
                      className="w-full bg-surface border border-border rounded-lg pl-9 pr-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-1 focus:ring-accent"
                      placeholder="Buscar o crear nuevo artista..."
                      value={searchTerm}
                      onClick={() => setIsArtistDropdownOpen(true)}
                      onChange={(e) => {
                        setSearchTerm(e.target.value);
                        setIsArtistDropdownOpen(true);
                        // Limpiar ID si cambian el texto
                        const exactMatch = artists.find(a => a.name.toLowerCase() === e.target.value.toLowerCase());
                        if (exactMatch) {
                          setSelectedArtistId(exactMatch.id);
                        } else {
                          setSelectedArtistId('');
                        }
                      }}
                      disabled={isSubmitting}
                    />
                  </div>

                  {isArtistDropdownOpen && (
                    <div className="absolute top-full left-0 z-50 mt-1 w-full bg-surface-elevated border border-border rounded-xl shadow-2xl p-2 animate-fade-in max-h-60 flex flex-col">
                      <div className="overflow-y-auto flex-1 space-y-0.5 max-h-40">
                        {artists.filter(a => a.name.toLowerCase().includes(searchTerm.toLowerCase())).length === 0 ? (
                          <div className="p-2 text-center">
                            <p className="text-[11px] text-text-secondary mb-1">No se encontró el artista.</p>
                            <p className="text-xs font-medium text-accent">"{searchTerm}" será creado como uno nuevo.</p>
                          </div>
                        ) : (
                          artists
                            .filter(a => a.name.toLowerCase().includes(searchTerm.toLowerCase()))
                            .map((artist) => {
                              const isSelected = selectedArtistId === artist.id || searchTerm.toLowerCase() === artist.name.toLowerCase();
                              return (
                                <button
                                  key={artist.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedArtistId(artist.id);
                                    setSearchTerm(artist.name);
                                    setIsArtistDropdownOpen(false);
                                  }}
                                  className={`w-full flex items-center justify-between p-2 rounded-lg text-xs transition-colors text-left ${
                                    isSelected 
                                      ? 'bg-accent/10 text-accent-light font-medium' 
                                      : 'text-text-primary hover:bg-surface'
                                  }`}
                                >
                                  <span className="flex items-center gap-2">
                                    <span className="w-4 h-4 rounded-full bg-accent/20 text-accent-light flex items-center justify-center text-[8px] font-bold">
                                      {artist.name.substring(0, 2).toUpperCase()}
                                    </span>
                                    {artist.name}
                                  </span>
                                  {isSelected && <Check className="w-3.5 h-3.5 text-accent-light" />}
                                </button>
                              );
                            })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button 
                  type="button" 
                  variant="ghost" 
                  onClick={() => {
                    setIsModalOpen(false);
                    setNewMatrixName('');
                    setSelectedArtistId('');
                    setSearchTerm('');
                    setIsArtistDropdownOpen(false);
                  }}
                  disabled={isSubmitting}
                >
                  Cancelar
                </Button>
                <Button 
                  type="submit" 
                  disabled={isSubmitting || !newMatrixName.trim() || (!selectedArtistId && !searchTerm.trim())}
                >
                  {isSubmitting ? 'Creando...' : 'Crear matriz'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function MatricesPage() {
  return (
    <Suspense fallback={
      <div className="flex justify-center items-center h-96">
        <Loader2 className="w-8 h-8 animate-spin text-accent" />
      </div>
    }>
      <MatricesContent />
    </Suspense>
  );
}
