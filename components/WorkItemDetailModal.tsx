
import React, { useState, useEffect } from 'react';
import { type WorkItem, type Comment } from '../types';
import { addWorkItemComment, updateWorkItemField, getDirectChildWorkItems, deleteWorkItem, getWorkItemTypeStates, getWorkItemDetails } from '../services/azureDevopsService';
import { TimeEntryModal } from './TimeEntryModal';
import { CreateChildModal } from './CreateChildModal';

interface WorkItemDetailModalProps {
    item: WorkItem;
    comments: Comment[];
    lineas?: WorkItem[]; // Optional: If passed, we show them, otherwise we might fetch children dynamically
    isLoading: boolean;
    error: string | null;
    onClose: () => void;
    pat: string;
    orgName: string;
    projectName: string;
}

const formatDateOnly = (dateString: string | undefined): string => {
    if (!dateString) return 'N/A';
    try {
        const date = new Date(dateString);
        const day = String(date.getUTCDate()).padStart(2, '0');
        const month = String(date.getUTCMonth() + 1).padStart(2, '0');
        const year = date.getUTCFullYear();
        return `${day}/${month}/${year}`;
    } catch (e) {
        return dateString;
    }
};

const formatDateTime = (dateString: string | undefined): string => {
    if (!dateString) return 'N/A';
    try {
        const date = new Date(dateString);
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const year = date.getFullYear();
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        return `${day}/${month}/${year} ${hours}:${minutes}`;
    } catch (e) {
        return dateString;
    }
};

const CommentsLoadingSpinner: React.FC = () => (
     <div className="flex justify-center items-center p-4">
        <svg className="animate-spin h-6 w-6 text-brand-primary" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
        </svg>
    </div>
);

const DetailPill: React.FC<{ label: string; value: string | number }> = ({ label, value }) => (
    <div className="bg-light-bg dark:bg-dark-bg p-3 rounded-md">
        <p className="font-semibold text-gray-600 dark:text-gray-300 text-xs truncate">{label}</p>
        <p className="truncate" title={String(value)}>{String(value)}</p>
    </div>
);

const tagColors = [
  'bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-300',
  'bg-pink-100 text-pink-800 dark:bg-pink-900 dark:text-pink-300',
  'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-300',
  'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-300',
  'bg-lime-100 text-lime-800 dark:bg-lime-900 dark:text-lime-300',
];

const getTagColor = (index: number) => tagColors[index % tagColors.length];

type Tab = 'info' | 'children' | 'comments';

export const WorkItemDetailModal: React.FC<WorkItemDetailModalProps> = ({ item, comments: initialComments, lineas: initialLineas, isLoading, error, onClose, pat, orgName, projectName }) => {
    const [activeTab, setActiveTab] = useState<Tab>('info');
    
    // Field State
    const fields = item.fields;
    const tags = fields['System.Tags']?.split('; ').filter(Boolean) || [];
    
    // Description Editing
    const [isEditingDesc, setIsEditingDesc] = useState(false);
    const [descValue, setDescValue] = useState(fields['System.Description'] || '');
    const [isSavingDesc, setIsSavingDesc] = useState(false);

    // Comments State
    const [newComment, setNewComment] = useState('');
    const [isSendingComment, setIsSendingComment] = useState(false);
    const [localComments, setLocalComments] = useState<Comment[]>([]);
    const allComments = [...(localComments), ...initialComments].sort((a, b) => new Date(b.createdDate).getTime() - new Date(a.createdDate).getTime());

    // Children Management State
    const [childItems, setChildItems] = useState<WorkItem[]>(initialLineas || []);
    const [isLoadingChildren, setIsLoadingChildren] = useState(false);
    const [showCreateChildModal, setShowCreateChildModal] = useState(false);
    
    // State Management
    const [currentState, setCurrentState] = useState(fields['System.State']);
    const [availableStates, setAvailableStates] = useState<string[]>([]);

    // Time Entry Modal
    const [showTimeEntryModal, setShowTimeEntryModal] = useState(false);

    // Identify Item Type Context
    const isPbi = fields['System.WorkItemType'] === 'Product Backlog Item';
    const isTask = fields['System.WorkItemType'] === 'Task';
    const isLinea = fields['System.WorkItemType'].toLowerCase() === 'linea';
    
    // Hierarchy Context for Logic (is this task a Week or a Real Task?)
    const [isWeekTask, setIsWeekTask] = useState(false);

    // Load States & Children if not Linea
    useEffect(() => {
        const init = async () => {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            
            // 1. Fetch Available States
            try {
                const states = await getWorkItemTypeStates(pat, orgUrl, projectName, fields['System.WorkItemType']);
                setAvailableStates(states);
            } catch (e) {
                console.warn("Could not fetch states", e);
                setAvailableStates([currentState]); // Fallback
            }

            // 2. Determine if this task is a Week (child of PBI) or Real Task (child of Task)
            if (isTask) {
                if (fields['System.Parent']) {
                    try {
                        const [parent] = await getWorkItemDetails(pat, orgUrl, [fields['System.Parent']], ['System.WorkItemType']);
                        if (parent && parent.fields['System.WorkItemType'] === 'Product Backlog Item') {
                            setIsWeekTask(true);
                        }
                    } catch (e) {
                        console.warn("Could not fetch parent type", e);
                    }
                }
            }

            // 3. Fetch Children if management is needed (PBI or Task) and not provided
            if ((isPbi || isTask) && !isLinea) {
                setIsLoadingChildren(true);
                try {
                    const children = await getDirectChildWorkItems(pat, orgUrl, projectName, [item.id]);
                    setChildItems(children);
                } catch (e) {
                    console.error("Error loading children", e);
                } finally {
                    setIsLoadingChildren(false);
                }
            }
        };
        init();
    }, [item.id, fields['System.WorkItemType'], pat, orgName, projectName]);


    const handleStateChange = async (newState: string) => {
        if (newState === currentState) return;
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            await updateWorkItemField(pat, orgUrl, projectName, item.id, '/fields/System.State', newState);
            setCurrentState(newState);
        } catch (e) {
            alert("Error al cambiar estado: " + (e instanceof Error ? e.message : 'Unknown'));
        }
    };

    const handleSendComment = async () => {
        if (!newComment.trim()) return;
        setIsSendingComment(true);
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            const added = await addWorkItemComment(pat, orgUrl, projectName, item.id, newComment);
            setLocalComments(prev => [added, ...prev]);
            setNewComment('');
        } catch (e) {
            const msg = e instanceof Error ? e.message : "Error desconocido";
            alert(`Error enviando comentario: ${msg}`);
        } finally {
            setIsSendingComment(false);
        }
    };

    const handleSaveDescription = async () => {
        setIsSavingDesc(true);
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            await updateWorkItemField(pat, orgUrl, projectName, item.id, '/fields/System.Description', descValue);
            setIsEditingDesc(false);
        } catch (e) {
            alert("No se pudo actualizar la descripción.");
        } finally {
            setIsSavingDesc(false);
        }
    };

    const handleDeleteChild = async (childId: number) => {
        if (!window.confirm("¿Estás seguro de eliminar este elemento? Esta acción no se puede deshacer.")) return;
        
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            await deleteWorkItem(pat, orgUrl, childId);
            setChildItems(prev => prev.filter(c => c.id !== childId));
        } catch (e) {
            alert("Error al eliminar: " + (e instanceof Error ? e.message : 'Unknown'));
        }
    };

    const refreshChildren = async () => {
        setIsLoadingChildren(true);
        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            const children = await getDirectChildWorkItems(pat, orgUrl, projectName, [item.id]);
            setChildItems(children);
        } catch (e) {
            console.error(e);
        } finally {
            setIsLoadingChildren(false);
        }
    };

    // Determine what label to show for children tab
    let childrenTabLabel = "Hijos";
    if (isPbi) childrenTabLabel = "Semanas Planificadas";
    else if (isWeekTask) childrenTabLabel = "Tareas Planificadas";
    else if (isTask) childrenTabLabel = "Sub-Tareas / Líneas";

    // Determine create button visibility
    // Allow create if PBI (creates Week) OR if Task is a Week (creates Real Task)
    const canCreateChildren = isPbi || isWeekTask;
    const createButtonLabel = isPbi ? "Agregar Semana" : "Agregar Tarea";

    return (
        <div 
            className="fixed inset-0 bg-black bg-opacity-70 z-50 flex justify-center items-center p-4 animate-fade-in"
            onClick={onClose}
        >
            <div 
                className="bg-light-card dark:bg-dark-card rounded-lg shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <header className="p-4 border-b border-gray-200 dark:border-gray-700 flex justify-between items-start gap-4 bg-light-card dark:bg-dark-card">
                    <div className="flex-1 min-w-0">
                         <div className="flex items-center gap-2 mb-1">
                            <span className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">{fields['System.WorkItemType']}</span>
                            <span className="text-gray-300 dark:text-gray-600">|</span>
                            <span className="text-xs font-mono text-gray-400">#{item.id}</span>
                         </div>
                        <h2 className="text-xl font-bold text-brand-primary truncate" title={fields['System.Title']}>
                            {fields['System.Title']}
                        </h2>
                    </div>
                    
                    <div className="flex items-center gap-3 shrink-0">
                         {/* State Selector */}
                         <select
                            value={currentState}
                            onChange={(e) => handleStateChange(e.target.value)}
                            className={`text-sm font-bold py-1 px-2 rounded border cursor-pointer focus:ring-2 focus:ring-brand-primary outline-none ${
                                currentState === 'Done' || currentState === 'Closed' ? 'bg-green-100 text-green-800 border-green-300' :
                                currentState === 'Active' || currentState === 'In Progress' ? 'bg-blue-100 text-blue-800 border-blue-300' :
                                'bg-gray-100 text-gray-800 border-gray-300'
                            }`}
                         >
                             {availableStates.map(st => (
                                 <option key={st} value={st}>{st}</option>
                             ))}
                         </select>

                        {!isPbi && (
                             <button 
                                onClick={() => setShowTimeEntryModal(true)}
                                className="bg-green-600 hover:bg-green-700 text-white text-xs font-bold py-2 px-3 rounded transition-colors flex items-center gap-1"
                            >
                                <span>⏱️</span> Cargar Horas
                            </button>
                        )}
                        <button onClick={onClose} className="p-1.5 rounded-full hover:bg-gray-200 dark:hover:bg-gray-600">
                             <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                </header>

                {/* Tabs Navigation */}
                <div className="flex border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50 px-4">
                    <button 
                        onClick={() => setActiveTab('info')}
                        className={`py-3 px-4 text-sm font-medium border-b-2 transition-colors ${activeTab === 'info' ? 'border-brand-primary text-brand-primary' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}
                    >
                        General
                    </button>
                    {!isLinea && (
                        <button 
                            onClick={() => setActiveTab('children')}
                            className={`py-3 px-4 text-sm font-medium border-b-2 transition-colors ${activeTab === 'children' ? 'border-brand-primary text-brand-primary' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}
                        >
                            {childrenTabLabel}
                        </button>
                    )}
                    <button 
                        onClick={() => setActiveTab('comments')}
                        className={`py-3 px-4 text-sm font-medium border-b-2 transition-colors ${activeTab === 'comments' ? 'border-brand-primary text-brand-primary' : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'}`}
                    >
                        Comentarios ({allComments.length})
                    </button>
                </div>

                {/* Content Area */}
                <main className="flex-1 overflow-y-auto p-6 bg-light-bg dark:bg-dark-bg">
                    
                    {/* TAB: INFO */}
                    {activeTab === 'info' && (
                        <div className="space-y-6 animate-fade-in">
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                                <DetailPill label="Asignado a" value={fields['System.AssignedTo']?.displayName ?? 'Sin asignar'} />
                                {isLinea ? (
                                    <>
                                        <DetailPill label="Fecha" value={formatDateOnly(fields['Custom.Fechalinea'])} />
                                        <DetailPill label="Horas" value={fields['Custom.Horas'] ?? '0'} />
                                    </>
                                ) : (
                                    <>
                                        <DetailPill label="Fecha Ingreso" value={formatDateOnly(fields['Custom.FechadeIngreso'] || fields['System.CreatedDate'])} />
                                        <DetailPill label="Fecha Entrega" value={formatDateOnly(fields['Custom.Fechadeentregaestimada'] || fields['Custom.Fechaentrega'])} />
                                        {isTask && (
                                            <DetailPill label="Estimación" value={fields['Custom.Horasestimadasdetarea'] ?? fields['Microsoft.VSTS.Scheduling.OriginalEstimate'] ?? '0'} />
                                        )}
                                    </>
                                )}
                            </div>

                            {tags.length > 0 && (
                                <div>
                                    <h3 className="text-xs font-bold text-gray-500 uppercase mb-2">Etiquetas</h3>
                                    <div className="flex flex-wrap gap-2">
                                        {tags.map((tag, index) => (
                                            <span key={tag} className={`text-xs font-medium px-2.5 py-0.5 rounded-full ${getTagColor(index)}`}>
                                                {tag}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <div>
                                <div className="flex justify-between items-center mb-2 border-b border-gray-200 dark:border-gray-700 pb-1">
                                     <h3 className="text-sm font-bold text-gray-700 dark:text-gray-200">Descripción</h3>
                                     {!isEditingDesc ? (
                                         <button onClick={() => setIsEditingDesc(true)} className="text-xs text-brand-primary hover:underline">Editar</button>
                                     ) : (
                                         <div className="flex gap-2">
                                             <button onClick={() => setIsEditingDesc(false)} className="text-xs text-gray-500 hover:underline" disabled={isSavingDesc}>Cancelar</button>
                                             <button onClick={handleSaveDescription} className="text-xs font-bold text-green-600 hover:underline" disabled={isSavingDesc}>
                                                {isSavingDesc ? 'Guardando...' : 'Guardar'}
                                             </button>
                                         </div>
                                     )}
                                </div>
                                
                                {isEditingDesc ? (
                                     <textarea
                                        className="w-full p-3 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-800 text-sm focus:ring-2 focus:ring-brand-primary outline-none"
                                        rows={8}
                                        value={descValue}
                                        onChange={(e) => setDescValue(e.target.value)}
                                     />
                                 ) : (
                                     <div className="prose dark:prose-invert max-w-none text-sm p-3 bg-white dark:bg-gray-800/40 rounded border border-gray-200 dark:border-gray-700/50 min-h-[100px]" 
                                          dangerouslySetInnerHTML={{ __html: fields['System.Description'] || '<span class="text-gray-400 italic">Sin descripción.</span>' }} 
                                     />
                                 )}
                            </div>
                        </div>
                    )}

                    {/* TAB: CHILDREN */}
                    {activeTab === 'children' && !isLinea && (
                        <div className="space-y-4 animate-fade-in">
                            <div className="flex justify-between items-center">
                                <h3 className="text-md font-bold text-gray-700 dark:text-gray-200">{childrenTabLabel}</h3>
                                {canCreateChildren && (
                                    <button 
                                        onClick={() => setShowCreateChildModal(true)}
                                        className="bg-brand-primary hover:bg-brand-secondary text-white text-xs font-bold py-2 px-3 rounded flex items-center gap-1 transition-colors"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                                            <path fillRule="evenodd" d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z" clipRule="evenodd" />
                                        </svg>
                                        {createButtonLabel}
                                    </button>
                                )}
                            </div>

                            {isLoadingChildren ? (
                                <div className="flex justify-center py-8"><svg className="animate-spin h-8 w-8 text-brand-primary" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg></div>
                            ) : childItems.length === 0 ? (
                                <p className="text-center text-gray-500 py-8 italic bg-gray-50 dark:bg-gray-800/50 rounded">
                                    No hay elementos hijos asociados.
                                </p>
                            ) : (
                                <div className="overflow-x-auto rounded border border-gray-200 dark:border-gray-700">
                                    <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                                        <thead className="bg-gray-50 dark:bg-gray-800 text-xs font-bold text-gray-500 uppercase tracking-wider text-left">
                                            <tr>
                                                <th className="px-4 py-3">ID</th>
                                                <th className="px-4 py-3">Título</th>
                                                <th className="px-4 py-3">Estado</th>
                                                <th className="px-4 py-3 text-center">Est. (h)</th>
                                                <th className="px-4 py-3 text-right">Acciones</th>
                                            </tr>
                                        </thead>
                                        <tbody className="bg-white dark:bg-dark-card divide-y divide-gray-200 dark:divide-gray-700 text-sm">
                                            {childItems.map(child => {
                                                const childEst = child.fields['Custom.Horasestimadasdetarea'] ?? child.fields['Microsoft.VSTS.Scheduling.OriginalEstimate'] ?? 0;
                                                const childInvest = child.fields['Custom.Horas'] ?? 0; // Only relevant if it's a Linea
                                                const isChildLinea = child.fields['System.WorkItemType'].toLowerCase() === 'linea';
                                                const val = isChildLinea ? childInvest : childEst;

                                                return (
                                                    <tr key={child.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                                                        <td className="px-4 py-3 font-mono text-xs text-gray-500">#{child.id}</td>
                                                        <td className="px-4 py-3 font-medium text-gray-800 dark:text-gray-200 truncate max-w-[200px]" title={child.fields['System.Title']}>
                                                            {child.fields['System.Title']}
                                                        </td>
                                                        <td className="px-4 py-3">
                                                            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300">
                                                                {child.fields['System.State']}
                                                            </span>
                                                        </td>
                                                        <td className="px-4 py-3 text-center font-bold text-gray-600 dark:text-gray-400">
                                                            {val}
                                                        </td>
                                                        <td className="px-4 py-3 text-right">
                                                            <button 
                                                                onClick={() => handleDeleteChild(child.id)}
                                                                className="text-red-500 hover:text-red-700 p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20"
                                                                title="Eliminar"
                                                            >
                                                                <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                                                </svg>
                                                            </button>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}

                    {/* TAB: COMMENTS */}
                    {activeTab === 'comments' && (
                        <div className="space-y-4 animate-fade-in">
                            <div className="bg-white dark:bg-gray-800/50 p-4 rounded border border-gray-200 dark:border-gray-700">
                                <textarea 
                                    className="w-full p-3 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary text-sm mb-2"
                                    rows={3}
                                    placeholder="Escribe un comentario..."
                                    value={newComment}
                                    onChange={(e) => setNewComment(e.target.value)}
                                />
                                <div className="flex justify-end">
                                    <button 
                                        onClick={handleSendComment} 
                                        disabled={isSendingComment || !newComment.trim()}
                                        className="bg-brand-primary text-white px-4 py-2 rounded text-sm font-bold hover:bg-brand-secondary disabled:opacity-50 transition-colors"
                                    >
                                        {isSendingComment ? 'Enviando...' : 'Comentar'}
                                    </button>
                                </div>
                            </div>

                            {isLoading ? (
                                <CommentsLoadingSpinner />
                            ) : allComments.length === 0 ? (
                                <p className="text-center text-gray-500 italic py-4">No hay comentarios aún.</p>
                            ) : (
                                <div className="space-y-3">
                                    {allComments.map(comment => (
                                        <div key={comment.id} className="bg-white dark:bg-gray-800 p-3 rounded border border-gray-100 dark:border-gray-700/50 shadow-sm">
                                            <div className="flex justify-between items-center mb-2">
                                                <div className="flex items-center gap-2">
                                                    <div className="font-bold text-sm text-gray-800 dark:text-gray-200">{comment.createdBy.displayName}</div>
                                                </div>
                                                <span className="text-xs text-gray-400">{formatDateTime(comment.createdDate)}</span>
                                            </div>
                                            <div className="prose dark:prose-invert max-w-none text-sm text-gray-600 dark:text-gray-300" dangerouslySetInnerHTML={{ __html: comment.renderedText || comment.text }} />
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                </main>
                
                {/* Modals */}
                {showTimeEntryModal && (
                    <TimeEntryModal
                        task={item}
                        pat={pat}
                        orgName={orgName}
                        projectName={projectName}
                        onSuccess={() => {
                            setShowTimeEntryModal(false);
                            alert("Horas cargadas exitosamente.");
                        }}
                        onCancel={() => setShowTimeEntryModal(false)}
                    />
                )}

                {showCreateChildModal && (
                    <CreateChildModal
                        parentItem={{ id: item.id, title: fields['System.Title'], type: fields['System.WorkItemType'] }}
                        currentUserDisplayName={item.fields['System.AssignedTo']?.displayName || ''}
                        pat={pat}
                        orgName={orgName}
                        projectName={projectName}
                        onSuccess={() => {
                            setShowCreateChildModal(false);
                            refreshChildren();
                        }}
                        onCancel={() => setShowCreateChildModal(false)}
                    />
                )}

            </div>
        </div>
    );
};
