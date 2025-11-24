
import React, { useState, useEffect } from 'react';
import { createChildTask, createWorkItem } from '../services/azureDevopsService';

interface CreateChildModalProps {
    parentItem: { id: number; title: string; type: string };
    currentUserDisplayName: string; 
    pat: string;
    orgName: string;
    projectName: string;
    onSuccess: () => void;
    onCancel: () => void;
    isRootPbi?: boolean; // New Prop: Are we creating a root item (PBI)?
    forceChildType?: string; // Optional override for what type to create
    availableAssignees?: string[]; // Suggestions for assignee
}

export const CreateChildModal: React.FC<CreateChildModalProps> = ({
    parentItem,
    currentUserDisplayName,
    pat,
    orgName,
    projectName,
    onSuccess,
    onCancel,
    isRootPbi = false,
    forceChildType,
    availableAssignees = []
}) => {
    const [title, setTitle] = useState('');
    const [date, setDate] = useState('');
    const [estimate, setEstimate] = useState<number | ''>('');
    const [assignee, setAssignee] = useState(currentUserDisplayName);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Auto-select first available assignee if currentUserDisplayName is empty but list is available
    useEffect(() => {
        if (!assignee && availableAssignees.length > 0 && !currentUserDisplayName) {
            setAssignee(availableAssignees[0]);
        } else if (currentUserDisplayName && !assignee) {
            setAssignee(currentUserDisplayName);
        }
    }, [availableAssignees, currentUserDisplayName]);

    // Determine what we are creating
    // If isRootPbi is true, we are creating 'Product Backlog Item'
    // If parent is PBI, we are creating 'Task' (Conceptually Week)
    // If parent is Task(Week), we are creating 'Task' (Real Task)
    
    const itemTypeToCreate = isRootPbi 
        ? 'Product Backlog Item' 
        : (forceChildType || 'Task');

    const isCreatingWeek = parentItem.type === 'Product Backlog Item' && !isRootPbi;
    const isCreatingRealTask = parentItem.type === 'Task' && !isRootPbi;

    // Label customization
    let modalTitle = "Agregar Elemento";
    if (isRootPbi) modalTitle = "Agregar Proyecto (PBI)";
    else if (isCreatingWeek) modalTitle = "Agregar Semana";
    else if (isCreatingRealTask) modalTitle = "Agregar Tarea Real";

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!title || !assignee) {
            setError("Título y Asignado a son obligatorios.");
            return;
        }

        setIsSubmitting(true);
        setError(null);

        try {
            const orgUrl = `https://dev.azure.com/${orgName}`;
            
            if (isRootPbi) {
                // Create Root Item
                await createWorkItem(
                    pat, orgUrl, projectName, 
                    'Product Backlog Item', 
                    title, assignee, date
                );
            } else {
                // Create Child Item
                await createChildTask(
                    pat,
                    orgUrl,
                    projectName,
                    parentItem.id,
                    title,
                    assignee,
                    date || undefined,
                    estimate === '' ? undefined : Number(estimate)
                );
            }
            onSuccess();
        } catch (err) {
            console.error(err);
            setError(err instanceof Error ? err.message : "Error al crear.");
            setIsSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/70 z-[70] flex items-center justify-center p-4 animate-fade-in">
            <div className="bg-light-card dark:bg-dark-card rounded-lg shadow-xl w-full max-w-md p-6" onClick={e => e.stopPropagation()}>
                <h2 className="text-xl font-bold text-brand-primary mb-1">
                    {modalTitle}
                </h2>
                {!isRootPbi && (
                    <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                        Dentro de: #{parentItem.id} - {parentItem.title}
                    </p>
                )}
                {isRootPbi && (
                    <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                        Creando nuevo proyecto raíz.
                    </p>
                )}

                {error && (
                    <div className="mb-4 p-2 bg-red-100 text-red-700 rounded text-sm">{error}</div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Título</label>
                        <input
                            type="text"
                            autoFocus
                            value={title}
                            onChange={e => setTitle(e.target.value)}
                            placeholder={isRootPbi ? "Nombre del Proyecto" : isCreatingWeek ? "Ej: Semana 1 - Frontend" : "Ej: Crear Componente Header"}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                        />
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                            Asignado a
                        </label>
                        {/* Datalist allows selection from list OR typing a new value */}
                        <input
                            list="assignees-list"
                            type="text"
                            value={assignee}
                            onChange={e => setAssignee(e.target.value)}
                            placeholder="Nombre del usuario..."
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                        />
                        <datalist id="assignees-list">
                            {availableAssignees.map(user => (
                                <option key={user} value={user} />
                            ))}
                        </datalist>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                                {isCreatingWeek || isRootPbi ? 'Fecha Inicio (Ref)' : 'Fecha Entrega'}
                            </label>
                            <input
                                type="date"
                                value={date}
                                onChange={e => setDate(e.target.value)}
                                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                            />
                        </div>
                        
                        {/* Only show estimate for Real Tasks (Level 3) */}
                        {isCreatingRealTask && (
                            <div>
                                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                                    Estimación (h)
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    step="0.5"
                                    value={estimate}
                                    onChange={e => setEstimate(e.target.value === '' ? '' : Number(e.target.value))}
                                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-md bg-light-bg dark:bg-dark-bg focus:outline-none focus:ring-2 focus:ring-brand-primary"
                                />
                            </div>
                        )}
                    </div>

                    <div className="flex justify-end gap-2 mt-6">
                        <button
                            type="button"
                            onClick={onCancel}
                            disabled={isSubmitting}
                            className="px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded transition-colors"
                        >
                            Cancelar
                        </button>
                        <button
                            type="submit"
                            disabled={isSubmitting}
                            className="px-4 py-2 bg-brand-primary hover:bg-brand-secondary text-white rounded font-bold transition-colors disabled:opacity-50"
                        >
                            {isSubmitting ? 'Creando...' : 'Crear'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};
